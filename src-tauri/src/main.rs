// Prevents additional console window on Windows in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod files;
mod menu;
mod updater;

use tauri::{webview::NewWindowResponse, WebviewWindowBuilder};
use tauri_plugin_window_state::StateFlags;

/// Window geometry and chrome are restored, but visibility is deliberately not
/// tracked: the window config starts hidden and Helk shows it explicitly once
/// the window-state plugin has finished restoring it.
const WINDOW_STATE_FLAGS: StateFlags = StateFlags::SIZE
    .union(StateFlags::POSITION)
    .union(StateFlags::MAXIMIZED)
    .union(StateFlags::FULLSCREEN)
    .union(StateFlags::DECORATIONS);

fn main() {
    tauri::Builder::default()
        .manage(files::QueueState::default())
        .plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            files::handle_second_instance(app, &argv, &cwd);
        }))
        .plugin(
            tauri_plugin_window_state::Builder::new()
                .with_state_flags(WINDOW_STATE_FLAGS)
                .build(),
        )
        .plugin(
            tauri_plugin_opener::Builder::new()
                .open_js_links_on_click(false)
                .build(),
        )
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            files::take_opened_files,
            files::read_opened_file
        ])
        .setup(|app| {
            let handle = app.handle().clone();

            let window_config = app
                .config()
                .app
                .windows
                .iter()
                .find(|config| config.label == "main")
                .or_else(|| app.config().app.windows.first())
                .cloned()
                .ok_or("no window configured")?;

            let nav_handle = handle.clone();
            let new_window_handle = handle.clone();
            let window = WebviewWindowBuilder::from_config(&handle, &window_config)?
                .on_navigation(move |url| {
                    if files::navigation_allowed(url) {
                        true
                    } else {
                        if url.scheme() == "https" {
                            files::open_external_if_https(&nav_handle, url.as_str());
                        }
                        false
                    }
                })
                .on_new_window(move |url, _features| {
                    if url.scheme() == "https" {
                        files::open_external_if_https(&new_window_handle, url.as_str());
                    }
                    NewWindowResponse::Deny
                })
                .on_download(|_webview, event| {
                    use tauri::webview::DownloadEvent;
                    match event {
                        DownloadEvent::Requested { url, destination } => {
                            eprintln!(
                                "[desktop] downloading {url} to {}",
                                destination.display()
                            );
                        }
                        DownloadEvent::Finished { url, success, .. } => {
                            if success {
                                eprintln!("[desktop] downloaded {url}");
                            } else {
                                eprintln!("[desktop] download failed: {url}");
                            }
                        }
                        _ => {}
                    }
                    true
                })
                .build()?;

            files::queue_startup_files(&handle);
            let application_menu = menu::build(&handle)?;
            let _ = app.set_menu(application_menu)?;

            // The window starts hidden (config `visible: false`) so the
            // window-state plugin can restore geometry before first paint.
            window.show()?;
            window.set_focus()?;

            updater::watch(handle.clone());
            Ok(())
        })
        .on_menu_event(menu::handle_menu_event)
        .build(tauri::generate_context!())
        .expect("error while building Helk")
        .run(|app, event| {
            #[cfg(target_os = "macos")]
            match event {
                tauri::RunEvent::Opened { urls } => {
                    files::handle_opened_urls(app, &urls);
                }
                tauri::RunEvent::Reopen {
                    has_visible_windows: false,
                    ..
                } => files::focus_main_window(app),
                _ => {}
            }
            #[cfg(not(target_os = "macos"))]
            let _ = (app, event);
        });
}
