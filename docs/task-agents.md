# Helk — Agent Execution Spec (`task-agents.md`)

Detailed task breakdown for agents (**Chief of Staff**, **Builder**, **Council**).
Zoomed-out human view: [task.md](./task.md). Architecture & roadmap: [ROADMAP.md](./ROADMAP.md).

---

## 0. Operating Model & Gates

- **Roles:**
  - **Chief of Staff:** Prioritizes tasks, enforces PR gates, applies trivial review fixes directly, delegates feature work to **Builder**, dispatches audits/stress tests to **Council**.
  - **Builder:** Implements one logical PR per task slice on a new branch from `main`. Never merges its own PR. Reports exact changed files, commits, verification output, PR URL, and deferred items.
  - **Council:** Read-only reviewer & tester. Audits diffs file-by-file, function-by-function. Runs uncached checks, hunts for unhinted bugs/races/data loss/perf issues, runs `ponytail-review` (`file:L<line>: <delete|stdlib|native|yagni|shrink> <what>. <replacement>.` + `net: -<N> lines possible.`), and returns **READY TO MERGE** or **FIX-BEFORE-MERGE**.
- **Design discipline (`ponytail`):** YAGNI, stdlib/native first, zero speculative abstractions, fewest files, shortest working diff. Leave deliberate ceilings marked with `ponytail:`.
- **Mandatory verification before any PR is marked ready:**
  ```bash
  npm run typecheck && npm test && npm run build
  cd server && go test -race -count=1 -v ./... && go vet ./... && go build ./...
  ```
- **Invariants (never break):**
  - App stays **100% offline-first** when no sync URL is configured (zero network calls, zero extra DOM).
  - Never lose data silently (tombstones for deletes, accepted-only outbox clear, never swallow IDB errors).
  - Keep GPL-3.0 `LICENSE` and `COPYRIGHT` intact.
  - Do not copy `assets/catalogue/` into `dist/` (Vite already bundles it) and never copy root unbuilt `sw.js` into `dist/`.

---

## 1. Current Baseline

- **`main`:** `df702cd` (**all of Phase 3 complete — PRs #6–#13 merged**):
  - **PR #6–#8:** Go sync server, `LocalDiskStore` `BlobStore`, TS `SyncClient`, Phase 2 data-safety fixes, `node --test`, runtime `dist/sw.js`.
  - **PR #9:** `SQLiteStore` (`modernc.org/sqlite`), shared `validateRecord()`, `HELK_AUTH_TOKEN`, `HELK_CORS_ORIGINS`, opt-in `SyncClient` + `outbox` wiring, real TS↔Go E2E test.
  - **PR #10 (`3c685c7`):** Sync Settings UI + live notes panel refresh.
  - **PR #11 (`2dc85cd`):** PR C1 — metadata sync (`book`, `shelf`, `progress`, `bookmark`).
  - **PR #12 (`86c2625`):** PR C2 — blob sync (`fileSha256`, `coverSha256`, `HEAD` dedup, eager covers, lazy verified on-open download).
  - **PR #13 (`df702cd`):** PR C3 — ink marks sync (`kind: 'mark'`, tombstones, live redraw).
- **Dependabot PR #1:** closed cleanly (legacy Electron `js-yaml` bump; Electron retiring in Phase 5).

### Locked-In Decisions
1. **Host target:** **Railway** (Go binary + minimal `Dockerfile` + persistent volume for `helk.db`).
2. **Blob backend:** **Cloudflare R2** on Railway (zero egress, S3-compatible, keeps volume small); keep `LocalDiskStore` as default for local dev.
3. **Encryption:** **E2E encryption from day one** (client-side Web Crypto AES-256-GCM; server stores opaque encrypted payloads & blobs).
4. **iPhone order:** **PWA first** → later **Capacitor** → thin **Swift** shell.

---

## 2. Active Queue (Ordered Execution)

### Completed (Phase 3 + Task D)
- [x] **Task A — PR #9** merged (`4b89fba`).
- [x] **Task B — PR #10** merged (`3c685c7`).
- [x] **Task C — PR #11 (`2dc85cd`), PR #12 (`86c2625`), PR #13 (`df702cd`)** merged.
- [x] **Task D — Dependabot PR #1** closed cleanly.

### Task E1 — E2E Encryption (Day One)
- **Owner:** Builder → Council.
- **Branch:** `feat/phase3-e2e-encryption` from `main`.
- **Scope:** Client-side Web Crypto AES-256-GCM encryption for sync JSON payloads and blobs before upload; decrypt & verify on pull/download. Zero Go schema changes required (server already treats `payload` as opaque JSON and blobs as opaque bytes).

### Pre-Deploy Frontend & UI/UX Sprint (from `Ui` thread)
- **Scope:** Polish core UI/UX before Railway deploy (`LocalDiskStore` remains default for solo local dev; **Cloudflare R2** deferred until public/open-source launch).

### Task E2 — Railway Deploy (R2 deferred until public launch)
- **Owner:** Builder → Council.
- **Branch:** `feat/deploy-r2-railway` from `main`.
- **Scope:**
  - Implement `R2Store` satisfying `blobs.BlobStore` (`aws-sdk-go-v2/service/s3`), selected via `BLOB_BACKEND=r2` (`local` default).
  - Minimal multi-stage `server/Dockerfile` + Railway volume config for `DATA_DIR/helk.db`.
  - Fail startup if `HELK_AUTH_TOKEN` is unset when `HELK_ENV=production`; restrict `HELK_CORS_ORIGINS`.

### Task F — Phase 4: Helk on iPhone (PWA First)
1. **PWA smoke test:** Deploy built `dist/` over HTTPS, install to iPhone home screen, test import PDF/EPUB, page turns, typed notes, offline reload via `dist/sw.js`, and Mac ↔ iPhone sync.
2. **Mobile perf & layout pass:** Measure cold load, shelf idle frame time, page-turn frame time, memory on mobile Safari; fix bottlenecks without forking the web core.
3. **Native shell (after user picks Capacitor vs Swift/WKWebView):** Durable storage, share-sheet "Open in Helk", Files/iCloud Drive picker, background sync, TestFlight build.

---

### Task G — Phase 5: Desktop without Electron
1. Scaffold Tauri wrapping the exact `dist/` Vite core.
2. Implement file associations (`.pdf`, `.epub`, `.txt`, `.md`), safe save/close, auto-updater, CI builds (macOS/Windows/Linux).
3. Verify parity and retire `desktop/` (Electron).

---

### Task H — Phase 6: Depth & Delight (pick one at a time)
- Library-wide full-text search
- Tags and smart shelves
- Reading stats, streaks, and goals
- Dictionary lookup
- Read-aloud
- Apple Pencil / Scribble
- Optional E2E encryption (client-side keys; server stores opaque JSON/blobs — schema is already ready)
- Android app

---

## 3. Handoff Checklist (Every Task)

Before marking any task done:
1. All verification commands pass with zero errors (include exact output).
2. No unrelated files or build artifacts committed.
3. New non-trivial logic has at least minimal unit + integration/functional test coverage.
4. PR opened against `main` (**do not merge before Council approves**).
5. Report back: changed files mapped to commits, test outputs, PR URL + HEAD SHA, deferred items / known ceilings (`ponytail:` comments).
