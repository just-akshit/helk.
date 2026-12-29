//! Update checks, preferences, and the daily background watch.
//!
//! Preferences live in `updates.json` under the app data directory and are
//! compatible with the previous shell's `{ off, told }` shape:
//! - `off`: automatic checks are switched off
//! - `told`: the version last announced by an automatic check

use std::{
    fs,
    io,
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
    time::Duration,
};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, Runtime};
use tauri_plugin_updater::UpdaterExt;

const STARTUP_DELAY: Duration = Duration::from_secs(5);
const DAY: Duration = Duration::from_secs(24 * 60 * 60);

static BUSY: AtomicBool = AtomicBool::new(false);

fn is_false(value: &bool) -> bool {
    !*value
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct Prefs {
    #[serde(default, skip_serializing_if = "is_false")]
    pub off: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub told: Option<String>,
}

pub fn read_prefs(path: &Path) -> Prefs {
    fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

pub fn write_prefs(path: &Path, prefs: &Prefs) -> io::Result<()> {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)?;
        }
    }
    let data = serde_json::to_vec(prefs).map_err(io::Error::other)?;
    fs::write(path, data)
}

fn prefs_path<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    app.path()
        .app_data_dir()
        .ok()
        .map(|dir| dir.join("updates.json"))
}

/// Automatic checks are enabled unless the reader has turned them off.
pub fn auto_enabled<R: Runtime>(app: &AppHandle<R>) -> bool {
    prefs_path(app)
        .map(|path| !read_prefs(&path).off)
        .unwrap_or(true)
}

/// Persist the "Update Automatically" preference.
pub fn set_auto<R: Runtime>(app: &AppHandle<R>, enabled: bool) {
    let Some(path) = prefs_path(app) else {
        return;
    };
    let mut prefs = read_prefs(&path);
    prefs.off = !enabled;
    if let Err(err) = write_prefs(&path, &prefs) {
        eprintln!("[updater] couldn't save update preferences: {err}");
    }
}

fn toast<R: Runtime>(app: &AppHandle<R>, message: &str) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let Ok(message) = serde_json::to_string(message) else {
        return;
    };
    let script = format!(
        "window.helk && window.helk.ui && window.helk.ui.toast({message}, 7000)"
    );
    let _ = window.eval(&script);
}

/// Look for an update. `asked` is true for the manual menu action, which always
/// answers the reader; automatic checks stay quiet when offline or up to date.
pub fn check<R: Runtime>(app: AppHandle<R>, asked: bool) {
    if tauri::is_dev() {
        if asked {
            toast(&app, "Only the installed app looks for updates.");
        }
        return;
    }
    if BUSY.swap(true, Ordering::SeqCst) {
        if asked {
            toast(&app, "Helk is already looking for an update.");
        }
        return;
    }
    tauri::async_runtime::spawn(async move {
        let result = run_check(&app, asked).await;
        BUSY.store(false, Ordering::SeqCst);
        if let Err(err) = result {
            eprintln!("[updater] {err}");
            if asked {
                toast(
                    &app,
                    "Helk couldn't get the update. Are you connected to the internet? You can also find the newest version on GitHub.",
                );
            }
        }
    });
}

async fn run_check<R: Runtime>(app: &AppHandle<R>, asked: bool) -> Result<(), String> {
    let updater = app
        .updater()
        .map_err(|err| format!("couldn't start the updater: {err}"))?;
    let update = updater
        .check()
        .await
        .map_err(|err| format!("update check failed: {err}"))?;

    let Some(update) = update else {
        if asked {
            let current = app.package_info().version.to_string();
            toast(app, &format!("Helk {current} is the newest version."));
        }
        return Ok(());
    };

    let version = update.version.clone();

    if asked {
        toast(app, &format!("Fetching Helk {version}…"));
        update
            .download_and_install(|_, _| {}, || {})
            .await
            .map_err(|err| format!("update install failed: {err}"))?;
        app.restart();
    }

    let Some(path) = prefs_path(app) else {
        toast(
            app,
            &format!(
                "Helk {version} is available. Check for Updates… in the Help menu to install it."
            ),
        );
        return Ok(());
    };
    let mut prefs = read_prefs(&path);
    if prefs.told.as_deref() == Some(version.as_str()) {
        return Ok(());
    }
    prefs.told = Some(version.clone());
    if let Err(err) = write_prefs(&path, &prefs) {
        eprintln!("[updater] couldn't save update preferences: {err}");
    }
    toast(
        app,
        &format!("Helk {version} is available. Check for Updates… in the Help menu to install it."),
    );
    Ok(())
}

/// Look once shortly after launch, then once a day while Helk stays open.
pub fn watch<R: Runtime>(app: AppHandle<R>) {
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(STARTUP_DELAY).await;
        if auto_enabled(&app) {
            check(app.clone(), false);
        }
        loop {
            tokio::time::sleep(DAY).await;
            if auto_enabled(&app) {
                check(app.clone(), false);
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use tempfile::tempdir;

    use super::*;

    #[test]
    fn missing_or_malformed_preferences_default_to_auto_on() {
        let dir = tempdir().unwrap();
        let missing = dir.path().join("updates.json");
        assert_eq!(read_prefs(&missing), Prefs::default());
        assert!(!read_prefs(&missing).off);

        let malformed = dir.path().join("broken.json");
        fs::write(&malformed, b"not json").unwrap();
        assert_eq!(read_prefs(&malformed), Prefs::default());
    }

    #[test]
    fn opt_out_and_announced_version_persist() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("updates.json");

        write_prefs(
            &path,
            &Prefs {
                off: true,
                told: None,
            },
        )
        .unwrap();
        assert_eq!(
            read_prefs(&path),
            Prefs {
                off: true,
                told: None,
            }
        );

        write_prefs(
            &path,
            &Prefs {
                off: false,
                told: Some("0.2.0".into()),
            },
        )
        .unwrap();
        assert_eq!(
            read_prefs(&path),
            Prefs {
                off: false,
                told: Some("0.2.0".into()),
            }
        );
    }

    #[test]
    fn missing_preferences_are_omitted_in_the_file() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("nested").join("updates.json");
        write_prefs(&path, &Prefs::default()).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "{}");
        assert_eq!(read_prefs(&path), Prefs::default());
    }
}
