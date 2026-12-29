# Helk — Task List (Zoomed Out)

High-level view of what's done and everything left to build.
For step-by-step implementation details, files, and verification commands, see [task-agents.md](./task-agents.md).

---

## Status at a Glance

| Phase | Summary | Status |
| --- | --- | --- |
| **0. Baseline** | Import Folio v1.0.1 (GPL-3.0) | Done |
| **1. Foundation** | Vite + TypeScript build, CI, runtime SW, tests | Done |
| **2. Notes & Highlights** | IndexedDB v2, typed notes, highlights, Markdown export | Done |
| **3. Helk Sync v1** | Go sync server + SQLite + BlobStore + auth/CORS + Settings UI + metadata/blob/ink sync (PRs #6–#13) | **Done** (`df702cd`) |
| **Task D. Repo Hygiene** | Dependabot PR #1 closed cleanly (legacy Electron retiring in Phase 5) | **Done** |
| **Task E1. E2E Encryption** | Web Crypto AES-256-GCM payload & blob encryption + PBKDF2-SHA256 310k + Settings passphrase (PR #15) | **Done** (`5d4c1b3`) |
| **TypeScript Migration** | All frontend modules migrated (`107 .ts`, `0 .js` in `src/`) + Vite dev worker fix (PRs #16–#31) | **Done** (`1a49701`) |
| **5. Desktop without Electron** | Tauri v2 shell replacing Electron; cross-platform CI installers; legacy `desktop/` retired | **Done** |
| **6. Depth & Delight** | Search (`Cmd/Ctrl+K`), tags & smart shelves, calm reading journal & commonplace card, note-collection export | **In Progress (6A–6D built)** |
| **4. Helk for iPhone** | PWA first → Capacitor → thin Swift shell (deferred until after 5 & 6) | Deferred |
| **Task E2. Production Deploy** | Railway/R2 production deployment (deferred until app is feature-complete) | Deferred |

---

## Completed — Phase 3 (All Sync v1, PRs #6–#13)

- [x] **Go sync server + `SQLiteStore` + `LocalDiskStore`** (PRs #6, #7, #9)
- [x] **TS `SyncClient` + `HELK_AUTH_TOKEN` + `HELK_CORS_ORIGINS` + live E2E test** (PRs #8, #9)
- [x] **Sync Settings UI + Live Notes Refresh** (PR #10)
- [x] **Metadata Sync (`book`, `shelf`, `progress`, `bookmark`)** (PR #11)
- [x] **Blob Sync (`fileSha256`, `coverSha256`, `HEAD` dedup, lazy verified download)** (PR #12)
- [x] **Ink Marks Sync (`kind: 'mark'`, tombstones, live redraw)** (PR #13)
- [x] **Dependabot PR #1 closed cleanly** (legacy `desktop/` `js-yaml` bump)
- [x] **E2E Encryption (`src/crypto.ts`, PR #15)** — AES-256-GCM payload/blob encryption, PBKDF2-SHA256 310k, auto-synced salt, Settings passphrase + recovery warning
- [x] **Full Frontend TypeScript Migration (PRs #16–#31)** — `src/` is 100% TypeScript (`107 .ts`, `0 .js`), strict typecheck, 199 tests, Vite build + dev-server worker fix

---

## Locked-In Decisions

1. **Host target:** **Railway** (Go binary + minimal `Dockerfile` + persistent volume for `helk.db`).
2. **Blob storage:** **Cloudflare R2** for Railway (zero egress, S3-compatible, keeps Railway volume small); keep `LocalDiskStore` as default for local dev.
3. **Encryption:** **End-to-end encryption from day one** (client-side Web Crypto AES-256-GCM; server stores opaque encrypted payloads & blobs).
4. **iPhone order:** **PWA first** → later **Capacitor** → thin **Swift** shell.
5. **Upstream Folio:** Periodic cherry-picks or hard fork (still open).

---

## Next Queue

### Completed — Phase 5: Desktop without Electron (Tauri v2)
- [x] **Design spec** — [docs/superpowers/specs/2026-12-29-helk-tauri-desktop-design.md](./superpowers/specs/2026-12-29-helk-tauri-desktop-design.md)
- [x] **Slice 5A — Helk branding + Tauri scaffold** — Rename user-facing Folio → Helk, `window.helk`, `src-tauri/`, icons, minimal `src/desktop.ts`
- [x] **Slice 5B — Desktop parity** — File associations (`.pdf`, `.epub`, `.txt`, `.md`, `.xml`), single-instance handoff, safe-close flush, native menus, window state, CSP, updater
- [x] **Slice 5C — CI & Electron retirement** — Cross-platform Tauri CI installers (PR #32, `b1104c3`), legacy `desktop/` Electron removed

### Deferred — Production Deploy & iPhone Testing
- [ ] **Task E2 — Railway Deploy (R2 deferred until public launch)** — Minimal `server/Dockerfile`, persistent volume for `helk.db`, fail startup if `HELK_AUTH_TOKEN` unset in prod
- [ ] **Task F — Phase 4: Helk on iPhone (PWA First)** — HTTPS preview test on real iPhone, mobile layout/perf polish, later Capacitor / thin Swift shell

### Deferred — Interactive Bookshelf, Themes, Lighting & Artistic Extras
- [ ] **Spec saved for later** — [docs/superpowers/specs/2026-12-29-helk-bookshelf-themes-design.md](./superpowers/specs/2026-12-29-helk-bookshelf-themes-design.md)
  - Themes: Roman Travertine, Retro Amber, Ancient Archive (Dither added separately later; no slot)
  - Per-book dynamic spotlight, two-stage hover/peek/open interaction, zoom-out 3D bookcase
  - 7 selected procedural Three.js lighting fixtures (2 candles, 3 desk lamps, 2 oil lamps; optional Blender `.glb` upgrades later)
  - Section 12 backlog: dust motes, time-of-day window light, shadow rays, shelf props, silk bookmark ribbons, ex-libris bookplates, ambient soundscape, quiet-hours transitions

---

## Phase 6 — Depth & Delight (in value order)

- [x] Library-wide full-text search (`Cmd/Ctrl+K`) — `src/library-search.ts`, `src/ui-search.ts`, `test/library-search.test.ts`
- [x] Tags and smart shelves — `src/tags.ts`, `src/arrange.ts`, `src/ui-panel.ts`, `test/tags.test.ts`
- [x] Reading stats, streaks, and daily Commonplace Card — `src/stats.ts`, `src/ui-panel.ts`, `src/main.ts`, `test/stats.test.ts`
- [x] Share/export note collections (per book & per tag Markdown) — `src/notes.ts`, `src/ui-panel.ts`, `test/notes.test.ts`
- [x] Dictionary lookup — `src/dictionary.ts`, `src/ui-book.ts` (`Define` in selection bar, offline-cached), `test/dictionary.test.ts`
- [ ] Read-aloud
- [ ] Apple Pencil / Scribble refinements
- [ ] Android app
