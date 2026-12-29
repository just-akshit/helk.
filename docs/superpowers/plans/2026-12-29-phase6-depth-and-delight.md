# Phase 6 — Depth & Delight Implementation Plan

**Date:** 2026-12-29
**Status:** Draft for review
**Scope:** Library-wide full-text search, tags & smart shelves, reading stats + commonplace quote card, and note-collection export / book metadata repair. *(Interactive 3D bookshelf, themes, and custom lighting remain deferred in [2026-12-29-helk-bookshelf-themes-design.md](../specs/2026-12-29-helk-bookshelf-themes-design.md).)*

---

## Guiding Constraints

- **Offline-first & private:** Zero external network requests; everything runs against existing local IndexedDB stores (`folio-library` v2 and `folio-text`).
- **Sync compatibility:** No breaking changes to `SyncKind`, `folio-library` store names, or server wire format. New optional fields on `BookMeta` (`tags?: string[]`, `readingMs?: number`, `finishedAt?: number`) travel inside the existing `book` sync payload automatically.
- **Minimalist Helk aesthetic:** No loud gamification, dashboards, or extra permanent chrome. New views open as calm keyboard-first overlays/sheets matching existing `ui-panel.ts` / `ui-book.ts` patterns.
- **Verification on every slice:** `npm run typecheck`, `npm test`, and `npm run build` must pass before moving to the next slice.

---

## Slice 6A — Library-Wide Full-Text Search (`Cmd/Ctrl+K`)

**Goal:** One fast, offline overlay that searches across every book's title, author, extracted page text (`folio-text`), and active notes/highlights — and jumps straight to the matching book and page.

### Files
- **New** [src/library-search.ts](../../../src/library-search.ts) — pure search & snippet logic (zero DOM/IDB dependencies):
  - `LibrarySearchHit`: `{ kind: 'book' | 'text' | 'note'; bookId: string; title: string; author?: string; page?: number; snippet: string; noteId?: string; score: number }`
  - `buildSnippet(text: string, query: string, radius = 56): string` — case-insensitive excerpt centered around first match with clean ellipsis trimming.
  - `searchLibrary(query: string, books: readonly BookMeta[], texts: Map<string, string[]>, notes: readonly Note[], limit = 60): LibrarySearchHit[]` — ranks title/author matches first, then notes/highlights, then full-text page hits (capped per book so one long book doesn't drown out others).
- **Edit** [src/store.ts](../../../src/store.ts) — add `getAllActiveNotes(): Promise<NoteRow[]>` (readonly scan of `notes`, filtering `!n.deleted`).
- **Edit** [src/textstore.ts](../../../src/textstore.ts) — add `getAllText(ids: readonly string[]): Promise<Map<string, string[]>>` (reads cached `folio-text` rows without forcing PDF re-extraction).
- **New** [src/ui-search.ts](../../../src/ui-search.ts) — lightweight modal overlay (`#lib-search`) opened via `Cmd/Ctrl+K` (or a subtle magnifying-glass button in the shelf bar):
  - Live debounced search (`100ms`), `↑`/`↓` selection, `Enter` to open the book (and jump to `page` via `reader.goToPage(page)` if applicable), `Esc` to close.
  - Filter chips: `All`, `Books`, `Notes`, `Text`.
- **Edit** [src/ui.ts](../../../src/ui.ts) and [src/main.ts](../../../src/main.ts) — register `Cmd/Ctrl+K` shortcut and wire `openHit(hit)`.
- **New** [test/library-search.test.ts](../../../test/library-search.test.ts) — unit tests for ranking, snippet trimming, per-book cap, empty/whitespace queries, and ignoring tombstoned notes.

### Acceptance Criteria
- Pressing `Cmd/Ctrl+K` from either shelf or reader opens the search overlay immediately and focuses the input.
- Typing finds matching books, notes/quotes, and cached full-text pages with readable snippets.
- Pressing `Enter` opens the book directly at the matching page.
- Books whose text hasn't been extracted yet still match by title, author, and notes without errors.

---

## Slice 6B — Tags & Smart Shelves

**Goal:** Let books belong to multiple tags/collections without duplicating files, plus automatic smart shelves (*Currently Reading*, *Annotated*, *Unfinished*, *Finished*, *Recently Added*). This also lays the clean grouping foundation for the future 3D Bookcase bays.

### Files
- **Edit** [src/types.ts](../../../src/types.ts) — add optional fields to `BookMeta`:
  - `tags?: string[]`
  - `finishedAt?: number`
- **New** [src/tags.ts](../../../src/tags.ts) — pure helpers:
  - `normalizeTag(raw: string): string` (trim, collapse spaces, lowercase comparison, preserve display case or canonical slug).
  - `addTag(tags: readonly string[] | undefined, raw: string): string[]`
  - `removeTag(tags: readonly string[] | undefined, raw: string): string[]`
  - `collectAllTags(books: readonly BookMeta[]): { tag: string; count: number }[]`
  - `SMART_SHELVES` + `matchSmartShelf(key: SmartShelfKey, book: BookMeta, noteCounts: Map<string, number>, markCounts: Map<string, number>): boolean`
- **Edit** [src/arrange.ts](../../../src/arrange.ts) — support grouping by `tag` and filtering by smart-shelf key while preserving all existing `GROUPS`/`ORDERS`.
- **Edit** [src/ui-panel.ts](../../../src/ui-panel.ts) — in the single-book info panel, add a compact tag editor (add via Enter/comma, click `×` to remove) persisted via `store.putBook(book)`.
- **Edit** [src/ui-shelf.ts](../../../src/ui-shelf.ts) — show smart-shelf filters and user tags inside the existing Arrange popover (`#arrange-pop`).
- **New** [test/tags.test.ts](../../../test/tags.test.ts) — unit tests for normalization, dedupe, tag counts, and every smart-shelf predicate.

### Acceptance Criteria
- A book can hold multiple tags; tags persist across reloads and travel automatically through the existing `book` sync outbox.
- Smart shelves dynamically reflect reading state, bookmarks/notes/marks counts, and recent additions without manual curation.
- Existing custom shelves and shelf order stay completely untouched.

---

## Slice 6C — Calm Reading Stats & "Commonplace Card"

**Goal:** Quiet, journal-like reading awareness — total time/pages read, gentle daily streak, finished count, and an occasional warm paper card resurfacing one of your own saved highlights.

### Files
- **New** [src/stats.ts](../../../src/stats.ts) — pure stats & commonplace logic:
  - `ReadingDay`: `{ date: string; ms: number; pages: number }` (`YYYY-MM-DD` local date)
  - `recordSession(days: ReadingDay[], date: string, ms: number, pages: number): ReadingDay[]`
  - `computeSummary(days: ReadingDay[], books: readonly BookMeta[], today: string)` → `{ todayMs, streakDays, booksFinished, totalHours }`
  - `pickCommonplaceNote(notes: readonly Note[], seedDate: string): Note | null` — deterministic daily pick from active notes that have a quote or body (same card all day, fresh card tomorrow).
- **Edit** [src/main.ts](../../../src/main.ts) — track active reading time only while a book is open and the tab/window is visible (`document.visibilityState === 'visible'`), flushed on book close / `pagehide` to `localStorage` (`helk.readingDays`).
- **Edit** [src/ui-panel.ts](../../../src/ui-panel.ts) — add a quiet **Reading Journal** section in the library panel showing today's time, streak (only if > 0), finished books, and today's **Commonplace Card** (clicking jumps to that highlight's book & page).
- **New** [test/stats.test.ts](../../../test/stats.test.ts) — unit tests for day rollovers, streak math (gaps reset, today-or-yesterday keeps streak alive), and deterministic daily note picking.

### Acceptance Criteria
- No distracting popups, confetti, or pressure badges — stats live calmly inside the library panel.
- Commonplace Card surfaces a real highlight/note when one exists and hides cleanly when there are no notes yet.
- Reading time stops counting immediately when the window is hidden or the book is closed.

---

## Slice 6D — Note Collection Export & Book Metadata Repair

**Goal:** Make annotations easy to take elsewhere and let users clean up messy PDF/TXT titles, authors, and spine colors.

### Files
- **Edit** [src/notes.ts](../../../src/notes.ts) — add `exportCollectionMarkdown(title: string, items: { book: BookMeta; notes: Note[] }[]): string` (clean multi-book Markdown grouped by book, sorted by page).
- **Edit** [src/ui-panel.ts](../../../src/ui-panel.ts):
  - Add **"Export notes…"** button for a single book or an entire tag/smart-shelf collection (downloads `.md` via existing blob download helper).
  - Add inline **"Edit details"** fields (Title, Author) in the single-book panel so messy filenames like `scan_042_final.pdf` can be cleanly renamed and synced.
- **Edit** [test/notes.test.ts](../../../test/notes.test.ts) — add tests for `exportCollectionMarkdown` (multiple books, empty books skipped or labeled cleanly, quote formatting).

### Acceptance Criteria
- Exporting a book or tag produces valid, clean Markdown with book titles, page numbers, blockquotes, and note bodies.
- Renaming a book's title or author updates the shelf/search immediately and persists via `store.putBook`.

---

## Delivery Order

1. **Slice 6A** — Library-wide search (`Cmd/Ctrl+K`) *(highest immediate utility)*
2. **Slice 6B** — Tags & smart shelves *(sets up future 3D Bookcase bays)*
3. **Slice 6C** — Calm reading stats & Commonplace Card
4. **Slice 6D** — Note collection export & book metadata repair

Each slice lands as its own focused PR (or sequential commits if you prefer) with unit tests, `npm run typecheck`, `npm test`, and `npm run build` green.

---

## Review Decisions Needed

1. **Scope:** Good with all 4 slices (**6A → 6B → 6C → 6D**), or want to cut/reorder any?
2. **Delivery:** Separate PR per slice, or build all 4 on one feature branch?
3. **Dictionary lookup / Read-aloud:** Left out of this first batch to keep scope tight — confirm you want those saved for a follow-up plan.
