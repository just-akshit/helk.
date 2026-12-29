//! Files handed to Helk by the OS: command-line arguments, Finder/file-manager
//! opens, and second-instance launches.
//!
//! Paths become one-time tokens that the webview can redeem exactly once for
//! raw bytes. No general filesystem access is exposed to the page.

use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
};

use serde::{Deserialize, Serialize};
use tauri::{ipc::Response, AppHandle, Emitter, Manager, Runtime, State, Url};
use tauri_plugin_opener::OpenerExt;
use uuid::Uuid;

/// Emitted to the webview when new files arrive while the app is already running.
pub const OPENED_EVENT: &str = "helk://opened";

/// Project home page, also the destination of the Help menu link.
pub const HOMEPAGE: &str = "https://github.com/just-akshit/helk";

const BOOK_EXTENSIONS: [&str; 5] = ["pdf", "epub", "txt", "md", "xml"];

/// One queued file, ready to be read once with its token.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct OpenedFile {
    pub token: String,
    pub name: String,
}

#[derive(Default)]
struct QueueInner {
    pending: Vec<PathBuf>,
    outstanding: HashMap<String, PathBuf>,
}

/// Pending files waiting for the webview to pick them up, and the one-time
/// tokens that have been handed out but not redeemed yet.
#[derive(Default)]
pub struct QueueState {
    inner: Mutex<QueueInner>,
}

impl QueueState {
    /// Add existing regular files to the queue, skipping anything that is not a
    /// readable file and deduplicating paths that are already pending.
    /// Returns how many new paths were queued.
    pub fn queue_paths<I>(&self, paths: I) -> usize
    where
        I: IntoIterator<Item = PathBuf>,
    {
        let mut inner = self.inner.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        let mut queued = 0;
        for path in paths {
            let Ok(metadata) = fs::metadata(&path) else {
                continue;
            };
            if !metadata.is_file() {
                continue;
            }
            let path = fs::canonicalize(&path).unwrap_or(path);
            if inner.pending.iter().any(|existing| existing == &path) {
                continue;
            }
            inner.pending.push(path);
            queued += 1;
        }
        queued
    }

    /// Take everything that is pending, issuing a fresh token for each file.
    pub fn take(&self) -> Vec<OpenedFile> {
        let mut inner = self.inner.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        let pending = std::mem::take(&mut inner.pending);
        pending
            .into_iter()
            .map(|path| {
                let token = Uuid::new_v4().to_string();
                let name = path
                    .file_name()
                    .map(|part| part.to_string_lossy().into_owned())
                    .unwrap_or_else(|| "book".to_string());
                inner.outstanding.insert(token.clone(), path);
                OpenedFile { token, name }
            })
            .collect()
    }

    /// Redeem a token. Tokens are removed immediately, whether or not the
    /// caller manages to read the file afterwards.
    pub fn claim(&self, token: &str) -> Option<PathBuf> {
        let mut inner = self.inner.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        inner.outstanding.remove(token)
    }

    #[cfg(test)]
    fn pending_len(&self) -> usize {
        self.inner
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .pending
            .len()
    }
}

/// Whether a string ends in one of the book extensions Helk handles
/// (case-insensitive). Query strings and fragments are ignored so `file:` URLs
/// can be checked before parsing.
pub fn has_book_extension(value: &str) -> bool {
    let path_part = value
        .split(['?', '#'])
        .next()
        .unwrap_or(value)
        .trim_end_matches('/');
    let name = path_part
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or(path_part);
    let Some((stem, extension)) = name.rsplit_once('.') else {
        return false;
    };
    if stem.is_empty() {
        return false;
    }
    BOOK_EXTENSIONS
        .iter()
        .any(|allowed| extension.eq_ignore_ascii_case(allowed))
}

/// The books among a command's words: paths, or `file:` URLs from a Linux file
/// manager. The first argument (the executable) is skipped.
pub fn books_in(args: &[String], cwd: &Path) -> Vec<PathBuf> {
    args.iter()
        .skip(1)
        .filter_map(|arg| {
            if arg.starts_with('-') || !has_book_extension(arg) {
                return None;
            }
            if arg.starts_with("file:") {
                return Url::parse(arg).ok()?.to_file_path().ok();
            }
            Some(cwd.join(arg))
        })
        .collect()
}

/// Queue books supplied on the app's own command line at startup.
pub fn queue_startup_files<R: Runtime>(app: &AppHandle<R>) {
    let args: Vec<String> = std::env::args().collect();
    let cwd = std::env::current_dir().unwrap_or_default();
    let paths = books_in(&args, &cwd);
    app.state::<QueueState>().queue_paths(paths);
}

/// The result of a second-instance launch: queue any books it carried, bring
/// the existing window forward, and let the page take the new files.
pub fn handle_second_instance<R: Runtime>(app: &AppHandle<R>, argv: &[String], cwd: &str) {
    let paths = books_in(argv, Path::new(cwd));
    let queued = app.state::<QueueState>().queue_paths(paths);
    focus_main_window(app);
    if queued > 0 {
        let _ = app.emit(OPENED_EVENT, ());
    }
}

/// macOS hands files opened through Finder/file associations to the running
/// app as URLs. Only supported book files are accepted.
#[cfg(target_os = "macos")]
pub fn handle_opened_urls<R: Runtime>(app: &AppHandle<R>, urls: &[Url]) {
    let paths: Vec<PathBuf> = urls
        .iter()
        .filter_map(|url| {
            if url.scheme() != "file" {
                return None;
            }
            let path = url.to_file_path().ok()?;
            if has_book_extension(&path.to_string_lossy()) {
                Some(path)
            } else {
                None
            }
        })
        .collect();
    if paths.is_empty() {
        return;
    }
    let queued = app.state::<QueueState>().queue_paths(paths);
    focus_main_window(app);
    if queued > 0 {
        let _ = app.emit(OPENED_EVENT, ());
    }
}

/// Bring the main window to the front, restoring it if it was minimized or the
/// app was hidden.
pub fn focus_main_window<R: Runtime>(app: &AppHandle<R>) {
    #[cfg(target_os = "macos")]
    let _ = app.show();
    if let Some(window) = app.get_webview_window("main") {
        if window.is_minimized().unwrap_or(false) {
            let _ = window.unminimize();
        }
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// The page may only stay on Helk's own origin (or the Vite dev server during
/// development). Everything else is blocked.
pub fn navigation_allowed(url: &Url) -> bool {
    if url.scheme() == "tauri" && url.host_str() == Some("localhost") && url.port().is_none() {
        return true;
    }
    #[cfg(windows)]
    {
        if url.scheme() == "https"
            && url.host_str() == Some("tauri.localhost")
            && url.port().is_none()
        {
            return true;
        }
    }
    if tauri::is_dev() {
        if let Ok(dev) = Url::parse("http://localhost:5173") {
            return url.origin() == dev.origin();
        }
    }
    false
}

/// Open an external URL in the system browser, but only if it is HTTPS.
pub fn open_external_if_https<R: Runtime>(app: &AppHandle<R>, url: &str) {
    let Ok(parsed) = Url::parse(url) else {
        return;
    };
    if parsed.scheme() != "https" {
        return;
    }
    if let Err(err) = app.opener().open_url(url, None::<&str>) {
        eprintln!("[desktop] couldn't open {url}: {err}");
    }
}

#[tauri::command]
pub fn take_opened_files(state: State<'_, QueueState>) -> Vec<OpenedFile> {
    state.take()
}

#[tauri::command]
pub async fn read_opened_file(
    state: State<'_, QueueState>,
    token: String,
) -> Result<Response, String> {
    let path = state
        .claim(&token)
        .ok_or_else(|| "This file is no longer available.".to_string())?;
    let bytes = tauri::async_runtime::spawn_blocking(move || fs::read(path))
        .await
        .map_err(|err| format!("Couldn't read the opened file: {err}"))?
        .map_err(|err| format!("Couldn't read the opened file: {err}"))?;
    Ok(Response::new(bytes))
}

#[cfg(test)]
mod tests {
    use std::fs;

    use tempfile::tempdir;

    use super::*;

    #[test]
    fn recognizes_book_extensions_case_insensitively() {
        for allowed in [
            "book.pdf",
            "BOOK.PDF",
            "book.epub",
            "notes.txt",
            "readme.md",
            "catalogue.xml",
            "/tmp/My Book.pdf",
            "file:///tmp/My%20Book.EPUB",
            "https://example.com/book.pdf?download=1#page=2",
        ] {
            assert!(has_book_extension(allowed), "expected {allowed} to match");
        }
        for other in ["book.zip", "book", "book.pdf.bak", ".pdf", "cover.png", "archive.tar.gz"] {
            assert!(!has_book_extension(other), "expected {other} not to match");
        }
    }

    #[test]
    fn books_in_parses_paths_urls_and_skips_non_books() {
        let dir = tempdir().unwrap();
        let cwd = dir.path();
        let abs_pdf = cwd.join("A.pdf");
        let space_txt = cwd.join("My Book.txt");
        let space_url = Url::from_file_path(&space_txt).unwrap().to_string();
        let zip_url = Url::from_file_path(cwd.join("not-a-book.zip")).unwrap().to_string();
        let relative = PathBuf::from("shelf").join("relative.epub");
        let args = vec![
            "/Applications/Helk.app/Contents/MacOS/helk".to_string(),
            abs_pdf.to_string_lossy().into_owned(),
            "--flag.pdf".to_string(),
            "cover.png".to_string(),
            relative.to_string_lossy().into_owned(),
            space_url,
            zip_url,
        ];
        assert_eq!(
            books_in(&args, cwd),
            vec![abs_pdf, cwd.join(&relative), space_txt]
        );
    }

    #[test]
    fn books_in_ignores_malformed_file_urls() {
        let dir = tempdir().unwrap();
        let valid = dir.path().join("valid.md");
        let valid_url = Url::from_file_path(&valid).unwrap().to_string();
        let args = vec![
            "helk".to_string(),
            "file://".to_string(),
            valid_url,
        ];
        assert_eq!(books_in(&args, dir.path()), vec![valid]);
    }

    #[test]
    fn queue_deduplicates_existing_files_and_skips_everything_else() {
        let dir = tempdir().unwrap();
        let book = dir.path().join("book.pdf");
        let notes = dir.path().join("notes.txt");
        fs::write(&book, b"pdf bytes").unwrap();
        fs::write(&notes, b"notes").unwrap();
        let missing = dir.path().join("missing.pdf");
        let folder = dir.path().join("folder.pdf");
        fs::create_dir(&folder).unwrap();

        let state = QueueState::default();
        let queued = state.queue_paths(vec![book.clone(), book.clone(), missing, folder, notes.clone()]);
        assert_eq!(queued, 2);
        assert_eq!(state.pending_len(), 2);

        let taken = state.take();
        assert_eq!(taken.len(), 2);
        assert_eq!(
            taken.iter().map(|entry| entry.name.as_str()).collect::<Vec<_>>(),
            vec!["book.pdf", "notes.txt"]
        );
        assert!(taken.iter().all(|entry| !entry.token.is_empty()));
        assert_ne!(taken[0].token, taken[1].token);
        assert_eq!(state.pending_len(), 0);
        assert!(state.take().is_empty());
    }

    #[test]
    fn tokens_are_one_time_and_invalid_tokens_are_rejected() {
        let dir = tempdir().unwrap();
        let book = dir.path().join("book.pdf");
        fs::write(&book, b"pdf bytes").unwrap();

        let state = QueueState::default();
        assert_eq!(state.queue_paths(vec![book.clone()]), 1);
        let taken = state.take();
        let entry = &taken[0];

        let path = state.claim(&entry.token).expect("token should be redeemed once");
        assert_eq!(fs::canonicalize(path).unwrap(), fs::canonicalize(&book).unwrap());
        assert_eq!(fs::read(&book).unwrap(), b"pdf bytes");
        assert!(state.claim(&entry.token).is_none());
        assert!(state.claim("not-a-real-token").is_none());
    }

    #[test]
    fn queue_allows_reopening_a_file_after_it_was_taken() {
        let dir = tempdir().unwrap();
        let book = dir.path().join("book.epub");
        fs::write(&book, b"epub").unwrap();

        let state = QueueState::default();
        assert_eq!(state.queue_paths(vec![book.clone()]), 1);
        let first = state.take();
        assert_eq!(first.len(), 1);
        assert_eq!(state.queue_paths(vec![book]), 1);
        let second = state.take();
        assert_eq!(second.len(), 1);
        assert_ne!(first[0].token, second[0].token);
    }

    #[test]
    fn navigation_only_allows_the_app_origin() {
        assert!(navigation_allowed(&Url::parse("tauri://localhost/").unwrap()));
        assert!(navigation_allowed(&Url::parse("tauri://localhost/index.html").unwrap()));
        assert!(!navigation_allowed(&Url::parse("tauri://localhost.evil.example/").unwrap()));
        assert!(!navigation_allowed(&Url::parse("https://example.com/").unwrap()));
        assert!(!navigation_allowed(&Url::parse("file:///tmp/book.pdf").unwrap()));
        assert!(!navigation_allowed(&Url::parse("http://tauri.localhost/").unwrap()));
        #[cfg(windows)]
        assert!(navigation_allowed(&Url::parse("https://tauri.localhost/").unwrap()));
        if tauri::is_dev() {
            assert!(navigation_allowed(&Url::parse("http://localhost:5173/").unwrap()));
            assert!(!navigation_allowed(&Url::parse("http://localhost:5174/").unwrap()));
        }
    }
}
