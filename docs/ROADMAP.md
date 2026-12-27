# Helk — Feature Audit & Roadmap

**Status:** planning. Baseline imported from [Folio](https://github.com/proclus381/folio) v1.0.1 (commit `a265b64`), GPL-3.0.

**What Helk is:** a personal, very fast 3D bookshelf and reader for PDFs and EPUBs, with notes, highlights, and a library that follows you between Mac and iPhone the way Apple Books does.

---

## 1. What Folio already does (audit)

| Area | What exists today |
| --- | --- |
| **3D shelf** | WebGL shelf (Three.js) with physically modelled books: cloth or leather bindings, stamped spines and covers, custom cloth colour, generated or own cover image. Selecting a book turns it face-out and pulls it forward; books glide to new places when the arrangement changes. |
| **Arranging** | One shelf or grouped into sections (author surname, title letter, reading status, or your own shelves as a stacked bookcase). Orders: added, recently read, title, author, colour, size, progress, most marked, manual. Books can be dragged along the shelf (press and hold) to reorder; custom shelves and named sections. |
| **Reading** | Real 3D opening/closing and page turns with curled leaves, light, shadow and paper translucency. Swipe, tap, drag a page corner. Single or spread view, zoom, right-to-left books, reading glass, dark pages. |
| **PDF** | Rendered with PDF.js; per-page thumbnail strip, contents, bookmarks, word search, selectable text. |
| **EPUB / text books** | EPUB, TXT, Markdown and similar inputs are typeset into a real fixed-page book by the project's own typesetter and can be re-set at any time. About ten typefaces, ~20 styles (novel, essay, modern, classic, press, critical, antique, gothic, Greek/Latin, Chinese, and more), controls for size, leading, margins, justification, indentation and hyphenation. Chapters, verse, quotations, tables, figures, footnotes and endnotes are handled. |
| **Finding your way** | Library search, in-book search, clickable contents, page thumbnails, named bookmarks, reading progress, reading status (reading now / not started / finished). |
| **Marking** | Freehand highlighter (yellow, pink), pen and pencil (lead grades, pressure, chisel/round tips), eraser, per-tool colours/sizes, undo/redo. Marks are stored as vector strokes in page-relative coordinates. A "Your notes" panel lists bookmarks, highlights and handwritten marks per book and jumps to them. |
| **Export** | Export any annotated book as a PDF with marks flattened in; full library backup as a ZIP (original PDFs, source EPUB/text files and `library.json` with metadata, shelves, progress, bookmarks and marks); restore merges without deleting. |
| **Room & materials** | Daylight plus candle, oil lamp and banker's lamp with brightness/warmth/liveliness; "follow the clock" daylight; wall: plaster, black, or the colour of the current book; board choices; seven paper types (wove, bright, antique, laid, bible, newsprint, coated) with weight, opacity, shine, wear and "other side shows through" settings; "wears as you read". |
| **Catalogue & import** | Built-in catalogue of free libraries — Project Gutenberg, Internet Archive, Standard Ebooks, Wikisource, Idealism Edition, Perseus, The Greek Library, Eulogikon. Import by file picker, drag and drop, a folder as a shelf, or from the catalogue. |
| **Offline & platforms** | Installable PWA with service-worker precache that runs fully offline; touch gestures and keyboard shortcuts; Electron desktop wrapper (Windows/macOS/Linux) adding file associations, native menus, safe save on close and auto-update via GitHub Releases. |
| **Privacy & storage** | No accounts, no server, no telemetry. Books, files, covers, marks and reading state live in the browser's IndexedDB/localStorage on each device. |

### The one big gap

**Every device is an island.** Folio has no sync and no accounts. Moving a book or your notes to another device is a manual ZIP backup/restore, and reading progress made on one device never reaches another. There are also **no typed notes** — only ink, highlights and bookmarks.

---

## 2. What Helk adds

### 2.1 Sync — what "like Apple Books" means here (clarified)

The goal is **Helk's own library sync across your devices**, with the experience of Apple Books + iCloud:

- Open or add a PDF/EPUB on the MacBook in Helk → it appears on the iPhone automatically, and vice versa.
- Reading position, progress, bookmarks, highlights, handwritten marks, typed notes, shelves/sections and covers follow along.
- Everything works offline; changes merge automatically when a device is back online.
- One account, devices linked once (like signing in to iCloud), then nothing to think about. Manual backup/restore stays as a safety net.

**This is not** an importer for Apple Books' own library or its iCloud storage. There is no public API for third-party apps to read your Apple Books library, and DRM-protected Apple Books purchases cannot be opened by Helk. Helk syncs **Helk's** books, in **Helk's** cloud. If you want a DRM-free file that is already on your Mac to come into Helk, "Open with Helk" / drag-and-drop / the iPhone share sheet does that.

### 2.2 Typed notes & richer highlights

- Notes attached to a selected passage (text anchor) or to a spot on a page (margin note), with an editor, edit/delete, jump-to-passage, and a per-book notes panel.
- Notes survive re-typesetting where the anchor is textual; scanned PDFs fall back to page rectangles.
- More highlight colours and note/underline styles on top of the existing ink tools.
- Notes export with page references; everything included in backups.
- Data model built with stable IDs and versions from day one so sync is straightforward.

### 2.3 Helk on iPhone (first) and Android (later)

- Installable PWA on iPhone first as the fastest testbed (the manifest and touch gestures already exist).
- Then a native shell (Capacitor or a thin Swift/WKWebView app) for durable on-device storage, "Open in Helk" from the share sheet, the Files/iCloud Drive picker for importing files, background sync and an App Store/TestFlight build.
- Phone-first polish: shelf layout, page-turn smoothness and storage handling on mobile GPUs/browsers.

### 2.4 Desktop without Electron

- Keep the Electron shell while the new features are being built.
- Replace it later with Tauri (Rust core + system webview) to shrink installers and memory use, keeping the same web UI. This improves startup and footprint, not shelf frame rate — the shelf is WebGL either way.

### 2.5 TypeScript and a build step

- Adopt Vite + TypeScript incrementally (new modules in TS, convert the rest in focused passes), keeping the framework-free runtime and the WebGL/worker architecture.
- TypeScript is for correctness and maintainability, not speed. Performance budgets are measured instead: cold load, shelf idle frame time, page-turn frame time, memory.

### 2.6 Delight and depth (later, in value order)

More motion polish and micro-interactions; reading stats, streaks and goals; library-wide full-text search; tags and smart shelves; dictionary lookup; read-aloud; Apple Pencil/Scribble; Android app; optional end-to-end encryption; sharing/export of notes.

---

## 3. Architecture direction

```
                    ┌─────────────────────────────┐
                    │  Web core (TypeScript, Vite) │
                    │  3D shelf · reader · notes   │
                    └───────┬─────────┬───────────┘
                            │         │
             ┌──────────────┘         └───────────────┐
             ▼                                        ▼
   PWA (Mac/Windows/Android)              Native shells
   browser · installed app                iPhone (Capacitor/Swift)
                                           desktop (Tauri, later)
                            │
                            ▼
                 ┌─────────────────────┐
                 │  Helk Sync service  │
                 │  API + auth         │
                 │  Postgres + object  │
                 │  storage for files  │
                 └─────────────────────┘
```

- **One web core, several shells.** The PWA is the primary target and testbed; the native shells wrap the same core.
- **Local-first.** Each device keeps the complete library locally (as Folio does) and syncs in the background. Offline reading is never blocked by the network.
- **Helk Sync service.** A small API of our own: TypeScript (Node or Bun) by default so the language and types are shared end-to-end; Go is the alternative if we prefer a tiny single binary. Postgres for records, S3-compatible object storage (e.g. Cloudflare R2) for book files, email magic-link or passkey auth. Self-hostable; a small personal deployment is cheap.
- **Sync model.** Stable IDs for books, annotations and notes; file blobs addressed by SHA-256 and uploaded once; per-record `updatedAt`/revision for merge; progress is last-write-wins; annotations and notes are per-record with tombstones for deletes; a manual backup can seed the first device. End-to-end encryption is designed in as an optional later layer (keys stay on devices).
- **Alternative considered: iCloud Drive / CloudKit.** Least code if the product is Apple-only and needs no server, but it cannot sync the web app or an Android app and ties the data model to Apple. Rejected as the base; could be offered later as an optional transport for the Apple apps.

---

## 4. Roadmap (order, not dates)

| Phase | Deliverable | Done when |
| --- | --- | --- |
| **0. Baseline** | Import Folio (done); commit it to Helk; keep upstream as a read-only remote for cherry-picks | Repo builds/runs from a clean clone |
| **1. Foundation** | Vite + TypeScript (allow JS during migration), dev/build scripts, PWA preview deployment, baseline performance numbers, first smoke test on an iPhone home-screen install | Same behaviour as upstream; `npm run build` output runs as PWA on Mac and iPhone |
| **2. Notes & highlights** | Annotation/note data model with stable IDs and anchors; typed notes UI; notes panel; jump to note; export; more highlight colours | Can write, edit, delete and jump to notes in a PDF and in an EPUB-derived book; existing marks still load |
| **3. Helk Sync v1** | Backend language/host decision, auth, schema and API, upload/download, delta sync, conflict handling, sync status UI, self-host setup | A book added on Mac appears on iPhone (PWA); progress, bookmark, highlight, note and shelf changes sync both ways; offline edits merge safely |
| **4. Helk for iPhone** | Native shell (Capacitor or Swift), durable storage, share-sheet import, Files/iCloud Drive picker, background sync, TestFlight build | Install from TestFlight; add a PDF from Files on iPhone and open it on Mac; sync continues in background |
| **5. Desktop without Electron** | Tauri shell, file associations, updater, CI builds | Installer and app work on macOS/Windows/Linux; Electron retired |
| **6. Depth & delight** | Reading stats/goals, library-wide full-text search, smart shelves/tags, dictionary, read-aloud, Apple Pencil/Scribble, Android, optional E2E encryption | Chosen items shipped without regressing the performance budgets |

Notes that apply throughout:

- Do **not** fork the core for the mobile app — fix and improve the shared web core.
- Keep upstream's GPL-3.0 licence and notices; if Helk is distributed, its source must be available under GPL-3.0 too.
- Each phase ends with the app still working as a plain offline PWA.

---

## 5. Decisions to settle

1. **Sync hosting:** one hosted personal instance vs self-hosted only, and where (e.g. Fly.io/Railway + R2, or a small VPS).
2. **Backend language:** TypeScript (default) or Go.
3. **Encryption:** standard encryption at rest in v1, end-to-end encryption later — or E2E from the start.
4. **iPhone shell:** PWA first, then Capacitor vs thin Swift app.
5. **Upstream tracking:** periodically merge Folio improvements vs hard fork.
6. **Ink sync fidelity:** stroke-level vector sync (recommended) vs flattened page images.

## 6. Non-goals for now

- Reading or importing Apple Books' own iCloud library, or any DRM-protected books.
- Building a store, social network or multi-tenant SaaS.
- Rewriting the 3D engine or moving to a SPA framework for its own sake.
