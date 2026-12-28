# Helk Tauri Desktop Design

**Date:** 2026-12-29  
**Status:** Approved for implementation  
**Phase:** 5 — Desktop without Electron

## 1. Goal

Replace the inherited Electron shell with a Tauri v2 desktop app named **Helk** that wraps the existing Vite web core, preserves the offline-first library and reading behavior, and reaches desktop parity before Electron is removed.

The web/PWA app remains the primary target. Deployment and iPhone work are intentionally deferred; Phase 5 and Phase 6 come first.

## 2. Non-goals

- No app-store release, code signing certificate, or production Railway/Vercel deployment in this phase.
- No changes to reading, typesetting, notes, sync, or storage schemas beyond desktop integration hooks and user-facing branding.
- No redesign of the web UI.
- No renaming of internal compatibility identifiers or upstream legal notices.

## 3. Identity and branding

### New desktop identity

| Item | Value |
| --- | --- |
| Product name | `Helk` |
| Bundle identifier | `io.github.just-akshit.helk` |
| Rust crate / executable | `helk` |
| Window title | `Helk` |
| Release repository | `just-akshit/helk` |

### User-facing rename

Replace visible app-name references to Folio with Helk, including:

- `index.html` title, description, and Apple mobile title.
- `manifest.webmanifest` `name`, `short_name`, and description.
- Backup filename and messages (`main.ts`).
- Settings copy (`ui-panel.ts`).
- README and project docs, while preserving historical references that describe the upstream Folio baseline.
- Tauri menus, window title, installer metadata, and updater display text.

### Compatibility identifiers that stay unchanged

These are not user-facing branding and changing them would risk data loss, styling changes, or legal issues:

- `folio.*` localStorage keys and existing IndexedDB database names: `folio-library`, `folio-pages`, `folio-text`.
- Backup file format and restore compatibility.
- Font family names: `Folio Serif`, `Folio Display`, `Folio Caps`, and their font files.
- Internal shader functions, CSS/JS symbols, and typographic uses of the term “folio” (page numbering), e.g. `head: 'folio'` and `folioLining`.
- GPL-3.0 licence, `COPYRIGHT`, and upstream Folio attribution.

The global debug/app handle changes from `window.folio` to `window.helk`.

Existing Electron libraries are not migrated automatically because Electron and Tauri use different webview data stores. Cross-shell migration continues to use the existing ZIP backup/restore flow.

## 4. Architecture

```text
Vite web core (src/ -> dist/)
        │
        ├── Browser / PWA (unchanged)
        │
        └── Tauri v2 desktop shell (src-tauri/)
                ├── native window + menus
                ├── file associations + single-instance queue
                ├── safe-close flush bridge
                ├── window-state plugin
                └── updater + GitHub releases
```

### Repository layout

```text
src/desktop.ts                 Frontend-only Tauri bridge, loaded only in Tauri
src-tauri/
  Cargo.toml
  build.rs
  tauri.conf.json
  capabilities/default.json
  icons/                       Generated from existing Helk/Folio app icon
  src/
    main.rs                    Tauri builder, plugins, commands, run loop
    files.rs                   Pending-file queue, allowed extensions, one-time tokens
    menu.rs                    Native menu construction and events
    updater.rs                 Update check, preferences, daily schedule
test/                          Frontend tests, including any pure desktop helpers
.github/workflows/desktop.yml  Replaced with Tauri CI in slice 5C
```

### Build configuration

- `beforeDevCommand`: `npm run dev`
- `devUrl`: `http://localhost:5173`
- `beforeBuildCommand`: `npm run build`
- `frontendDist`: `../dist`
- `app.windows[0].useHttpsScheme`: `true`
- Window defaults: 1280×860, minimum 480×480, Helk title, background `#e6e3db`.
- Root npm scripts:
  - `desktop:dev`: `tauri dev`
  - `desktop:build`: `tauri build`
- npm dev dependency: `@tauri-apps/cli` v2.
- npm runtime dependency: `@tauri-apps/api` v2 (used only by `src/desktop.ts`).
- Rust crates: `tauri` v2 plus official `tauri-plugin-single-instance`, `tauri-plugin-window-state`, `tauri-plugin-updater`, `tauri-plugin-process`, and `tauri-plugin-opener`.

The existing Vite build (`npm run build`) remains the single source of frontend assets; Tauri only consumes `dist/`.

## 5. Desktop bridge and data flow

`src/desktop.ts` is dynamically imported at startup only when Tauri internals are present (`__TAURI_INTERNALS__`). In a browser it does nothing, keeping the offline PWA free of Tauri code paths and network calls.

### Opening books from the OS

Supported extensions: `.pdf`, `.epub`, `.txt`, `.md`, `.xml`.

1. On startup, Rust collects book paths from process arguments.
2. On macOS, `RunEvent::Opened` supplies URLs opened through Finder/file associations.
3. With the single-instance plugin active, later launches forward their arguments to the running app, focus the window, and emit `helk://opened`.
4. Rust normalizes and validates paths and stores them in a pending queue of one-time tokens.
5. The frontend invokes `take_opened_files` to receive `{ token, name }` entries.
6. For each entry, `read_opened_file(token)` returns raw bytes via Tauri binary IPC (`tauri::ipc::Response`), and the token is removed immediately.
7. The bridge creates `File` objects and follows Electron behavior:
   - Multiple files: `window.helk.addFiles(files)`.
   - One file: queue a single import, then open the added/known book.

No generic filesystem or shell capability is exposed to the webview; tokens can be redeemed once and only for files the OS handed to Helk.

### Window close and save flush

Add an asynchronous `flush()` capability to the app layer:

- `saveNow()` remains synchronous for debounced UI state.
- The new flush waits for pending IndexedDB writes (equivalent to Electron's `store.listBooks()`/`store.countMarks()` barrier) before resolving.
- `src/desktop.ts` registers `getCurrentWindow().onCloseRequested`:
  - Prevent the close once.
  - Wait up to 3 seconds for `window.helk.flush()`.
  - Destroy the window and allow quitting.
  - Guard against duplicate close requests.

### Native menus

Rust builds the application menu:

- **File:** Add Books… (`CmdOrCtrl+O`, triggers `window.helk.pickFiles()`), Close/Quit.
- **Edit/View/Window:** standard platform roles, including fullscreen and devtools where appropriate.
- **Help:** Check for Updates…, Update Automatically checkbox, Helk on GitHub (opens only `https://` links through the opener plugin).

### Window state

`tauri-plugin-window-state` restores and saves position, size, and maximized state. The window remains hidden until restored to avoid flashing at the wrong position.

### Updater

- Tauri updater plugin configured with endpoint:
  `https://github.com/just-akshit/helk/releases/latest/download/latest.json`
- Public key comes from the generated updater keypair.
- Private signing key is supplied by the repository owner as a GitHub Actions secret (`TAURI_SIGNING_PRIVATE_KEY`, optional password); never committed.
- Automatic checks run shortly after startup and once per day; opt-out persists in the desktop app data directory.
- Manual “Check for Updates…” reports current/latest status or starts download/install and relaunch on supported platforms.
- Update display text uses Helk.

## 6. Security and compatibility

- CSP mirrors Electron’s policy, adapted for Tauri:
  - Default and scripts restricted to self.
  - `wasm-unsafe-eval` for the reader/PDF stack.
  - Inline importmap allowed only by its SHA-256 hash.
  - Workers from self/blob; styles from self/unsafe-inline.
  - Images/fonts/connect allow self/data/blob plus external HTTPS needed by the catalogue.
  - `object-src 'none'`, `base-uri 'none'`, `form-action 'none'`.
- Tauri capabilities allow only core window/event APIs and Helk’s commands; no generic shell/fs/http permissions.
- Navigation away from the app origin is blocked; external URLs open in the system browser only when `https:`.
- Webview permissions remain limited to persistent storage, clipboard write, and fullscreen where supported.
- Web Crypto and IndexedDB require the secure HTTPS custom-protocol origin; `useHttpsScheme` keeps that origin stable across releases and platforms.
- IndexedDB/localStorage are not cleared or renamed between desktop versions.

## 7. Error handling

- Missing/unreadable file tokens log a warning and are skipped; remaining books still import.
- Invalid or duplicate path arguments are filtered before queueing.
- Close-flush timeout still closes after 3 seconds rather than trapping the user; the timeout is logged.
- Update check failures (offline, unsigned build, no release) are non-blocking and surfaced only for manual checks.
- Unsupported file associations are ignored; existing single-file/multi-file import error toasts remain the user-facing error path.
- Tauri command failures reject the JS promise and are logged by the bridge without breaking normal browser behavior.

## 8. Verification

### Automated

Every slice must keep existing checks green:

```bash
npm run typecheck
npm test
npm run build
```

Rust checks once `src-tauri/` exists:

```bash
cd src-tauri
cargo test
cargo clippy --all-targets -- -D warnings
cargo check
```

Add Rust unit tests for:

- extension filtering and argument parsing,
- pending-file queue deduplication,
- one-time token redemption and rejection of reusable/invalid tokens,
- updater preference persistence/opt-out.

Add frontend tests for any pure desktop-bridge helpers and updated backup/branding behavior.

### Manual macOS smoke test

On the built Helk `.app`:

1. Launch, confirm window/title/menu and clean console (no CSP errors).
2. Import books, make notes/marks, close, reopen; library and reading state persist.
3. Open a PDF/TXT via Finder/file association while closed and while running.
4. Launch a second instance with a file; existing window focuses and opens/imports it.
5. Close with unsaved changes; reopen and confirm state was flushed.
6. Restore window size/position/maximized state.
7. Trigger Add Books menu shortcut and external GitHub link.
8. Verify updater reports “no update/offline” gracefully without a signed release.

### CI

Replace `.github/workflows/desktop.yml` in slice 5C with Tauri CI:

- Node 24, Rust stable, platform dependencies for Linux.
- Run frontend typecheck/tests/build, Rust tests/clippy, and `tauri build`.
- Upload macOS/Windows/Linux installers.
- Release workflow publishes signed updater artifacts when release notes/version are present and secrets are configured.

## 9. Delivery slices

### Slice 5A — Helk branding + Tauri scaffold

- Install Rust toolchain locally (not committed).
- Apply user-facing Helk rename and `window.helk`, preserving compatibility identifiers and GPL notices.
- Add `src-tauri/` scaffold, config, icons, capabilities, root scripts, and minimal `src/desktop.ts`.
- Verify `desktop:dev` and packaged `desktop:build` launch the app and persist a library.
- Add spec/plan docs and refresh stale task docs to put Phase 5/6 ahead of deferred deployment/E2E deployment work.

### Slice 5B — Desktop parity

- Pending-file queue, macOS open events, single-instance handoff, binary IPC, app-layer flush and safe close.
- Native menus and external-link handling.
- Window-state plugin.
- CSP/navigation/security restrictions.
- Updater plugin, preferences, startup/daily checks and manual menu action.
- Rust unit tests and macOS smoke verification.

### Slice 5C — Packaging, CI, and Electron retirement

- GitHub Actions Tauri build matrix and release/updater artifact workflow.
- Verify packaged installers across macOS/Windows/Linux (CI builds; local macOS smoke).
- Delete `desktop/` Electron files and old workflow.
- Update README/roadmap/task docs to mark Phase 5 complete and record deferred Phase 4/deployment work.

## 10. Acceptance criteria

- Helk desktop app runs from `npm run desktop:dev` and as a packaged bundle using the existing `dist/`.
- Browser/PWA build and tests produce no desktop-specific behavior or network calls.
- File associations, single-instance opening, safe close, menus, window state, CSP, and updater behavior match the agreed scope.
- User-facing app name is Helk; compatibility keys, library data, font names, and GPL/upstream notices remain intact.
- Electron is removed only after Tauri parity passes verification.
