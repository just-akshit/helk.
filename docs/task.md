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
| **Task E. Security & Deploy** | E2E encryption (day one) → Pre-Deploy UI/UX Sprint → Railway deploy (`LocalDiskStore` default; R2 deferred until public launch) | **Next** |
| **4. Helk for iPhone** | PWA first → Capacitor → thin Swift shell | Queued |
| **5. Desktop without Electron** | Tauri shell replacing Electron | Not started |
| **6. Depth & Delight** | Search, tags, stats, dictionary, read-aloud, Pencil, Android | Not started |

---

## Completed — Phase 3 (All Sync v1, PRs #6–#13)

- [x] **Go sync server + `SQLiteStore` + `LocalDiskStore`** (PRs #6, #7, #9)
- [x] **TS `SyncClient` + `HELK_AUTH_TOKEN` + `HELK_CORS_ORIGINS` + live E2E test** (PRs #8, #9)
- [x] **Sync Settings UI + Live Notes Refresh** (PR #10)
- [x] **Metadata Sync (`book`, `shelf`, `progress`, `bookmark`)** (PR #11)
- [x] **Blob Sync (`fileSha256`, `coverSha256`, `HEAD` dedup, lazy verified download)** (PR #12)
- [x] **Ink Marks Sync (`kind: 'mark'`, tombstones, live redraw)** (PR #13)
- [x] **Dependabot PR #1 closed cleanly** (legacy `desktop/` `js-yaml` bump)

---

## Locked-In Decisions

1. **Host target:** **Railway** (Go binary + minimal `Dockerfile` + persistent volume for `helk.db`).
2. **Blob storage:** **Cloudflare R2** for Railway (zero egress, S3-compatible, keeps Railway volume small); keep `LocalDiskStore` as default for local dev.
3. **Encryption:** **End-to-end encryption from day one** (client-side Web Crypto AES-256-GCM; server stores opaque encrypted payloads & blobs).
4. **iPhone order:** **PWA first** → later **Capacitor** → thin **Swift** shell.
5. **Upstream Folio:** Periodic cherry-picks or hard fork (still open).

---

## Next Queue

### Task E1 — E2E Encryption (Day One)
- [ ] Client-side AES-256-GCM encryption via Web Crypto (`src/crypto.ts`) for sync payloads and blobs.
- [ ] Passphrase-derived key (PBKDF2 / HKDF) stored in memory / optional local persistence; server never sees plaintext or key.
- [ ] Sync settings UI field for encryption passphrase + clear recovery warning.

### Pre-Deploy Frontend & UI/UX Sprint (from `Ui` thread)
- [ ] Polish core UI/UX before Railway deploy (`LocalDiskStore` stays default for solo local dev; **Cloudflare R2** deferred until public/open-source launch).

### Task E2 — Railway Deploy (R2 deferred until public launch)
- [ ] `R2Store` implementing `blobs.BlobStore` (`aws-sdk-go-v2/service/s3`), selected via `BLOB_BACKEND=r2` (`local` default).
- [ ] Minimal multi-stage `server/Dockerfile` + Railway config (persistent volume for `helk.db`, fail startup if `HELK_AUTH_TOKEN` unset in prod).

### Task F — Phase 4: Helk on iPhone (PWA First)
- [ ] **PWA smoke test on iPhone** — Install from home screen, test shelf/page-turns/notes/E2E sync on real mobile Safari.
- [ ] **Mobile polish** — Fix touch, layout, memory, and WebGL frame-time issues on phone.
- [ ] **Later: Capacitor → thin Swift shell** — Durable storage, share-sheet import, Files/iCloud Drive picker, background sync, TestFlight.

---

## Phase 5 — Desktop without Electron

- [ ] **Tauri shell** — Wrap the same Vite web core in Tauri (Rust core + system webview).
- [ ] **Desktop parity** — File associations (`.pdf`, `.epub`, `.txt`, `.md`), safe close, auto-updater, CI installers (macOS/Windows/Linux).
- [ ] **Retire Electron** — Remove `desktop/` once Tauri passes parity checks.

---

## Phase 6 — Depth & Delight (in value order)

- [ ] Library-wide full-text search
- [ ] Tags and smart shelves
- [ ] Reading stats, streaks, and goals
- [ ] Dictionary lookup
- [ ] Read-aloud
- [ ] Apple Pencil / Scribble refinements
- [ ] Android app
- [ ] Share/export note collections
