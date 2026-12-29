# Helk

A personal, very fast 3D bookshelf and reader for your PDFs and EPUBs — and a place where what you read, highlight and write stays yours.

Helk starts from [Folio](https://github.com/proclus381/folio) v1.0.1 and will grow into an offline-first, TypeScript library that syncs across Mac and iPhone like Apple Books, with typed notes, richer highlights and mobile apps.

**Status:** TypeScript frontend migration, notes/highlights, and Sync v1 with E2E encryption are complete. Phase 5 (Tauri v2 desktop shell) is in progress. See [docs/task.md](docs/task.md) and [docs/ROADMAP.md](docs/ROADMAP.md).

## Development

Requires Node 22.12+ (and Rust stable for the desktop shell):

```bash
npm ci
npm run dev        # Vite dev server at http://localhost:5173
npm run typecheck  # tsc --noEmit
npm test           # Node test runner (test/*.test.ts)
npm run build      # Production build in dist/
```

Desktop app (Tauri v2):

```bash
npm run desktop:dev
npm run desktop:build
```

## What's here

| Path | What it is |
| --- | --- |
| `src/` | 100% TypeScript frontend: 3D shelf, reader, typesetter, notes, sync client, catalogue, desktop bridge |
| `server/` | Optional Go sync backend (SQLite, blob store, auth/CORS) |
| `test/` | Unit, differential, and E2E tests (`test/*.test.ts`) |
| `src-tauri/` | Tauri v2 desktop shell (`io.github.just-akshit.helk`) |
| `assets/`, `fonts/`, `icons/` | Textures, book faces, typefaces, app icons |
| `vendor/` | Three.js, PDF.js, pdf-lib |
| `desktop/` | Legacy Electron shell (to be retired after Tauri parity) |
| `docs/` | Roadmap, task list, and design specs |

## Licence

GPL-3.0-only — see `LICENSE` and `COPYRIGHT`. Upstream Folio is © 2026 proclus381; bundled third-party parts keep their own licences (listed in `COPYRIGHT`). If you distribute a modified Helk, you must also make its source available under GPL-3.0.
