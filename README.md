# Helk

A personal, very fast 3D bookshelf and reader for your PDFs and EPUBs — and a place where what you read, highlight and write stays yours.

Helk starts from [Folio](https://github.com/proclus381/folio) v1.0.1 and will grow into an offline-first, TypeScript library that syncs across Mac and iPhone like Apple Books, with typed notes, richer highlights and mobile apps.

**Status:** baseline imported, planning. See [docs/ROADMAP.md](docs/ROADMAP.md) for the audit of what Folio already does, what Helk adds, the architecture and the phase plan.

## Try it now

The web app needs no build step:

```bash
python3 -m http.server 8765
# open http://localhost:8765
```

The desktop shell (Electron, as inherited from Folio) needs Node 22.12+:

```bash
cd desktop
npm ci
npm start
```

## What's here

| Path | What it is |
| --- | --- |
| `index.html`, `css/`, `js/` | The PWA shell and the app: 3D shelf, reader, typesetter, notes panel, catalogue |
| `assets/`, `fonts/`, `icons/` | Textures, book faces, typefaces, app icons |
| `vendor/` | Three.js, PDF.js, pdf-lib |
| `sw.js`, `manifest.webmanifest` | Offline cache and installable-app manifest |
| `desktop/` | Electron shell, installer config, tests and release notes |
| `docs/ROADMAP.md` | Feature audit, Helk additions, architecture and roadmap |

## Licence

GPL-3.0-only — see `LICENSE` and `COPYRIGHT`. Upstream Folio is © 2026 proclus381; bundled third-party parts keep their own licences (listed in `COPYRIGHT`). If you distribute a modified Helk, you must also make its source available under GPL-3.0.
