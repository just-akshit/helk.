# TypeScript migration evidence

Scope: first-party `src/**/*.js`, migrated one production module at a time. Runtime behavior and vendor sources remain unchanged. Tests live in `test/`. Strict type checking covers TypeScript while remaining JavaScript stays included with `allowJs` until its migration.

| Module | Verification | Browser evidence | Council |
| --- | --- | --- | --- |
| `icons.ts` (`7537719`) | Strict typecheck; 24 tests; production build. | 56 live DOM icons; null/undefined, identity and label checks. | Approved before this continuation. |
| `anim.ts` (`22e5610`) | Strict typecheck; 27 tests including three animation behavior tests; production build. | Theme transitions, damping and Settings interaction. | Exact emitted-runtime parity approved before this continuation. |
| `type/grounds.ts` (`8488953`) | Strict typecheck; 28 tests; production build. Golden coordinates cover parchment rules and title frame. | Ardia temporary localhost tab: actual Pdf writer generated 31 operations, zero lost numbers; Settings opened/closed; no page errors. | Type-erased JS exactly matches original; independent checks approved. |

| `type/hyphen.ts` (`6867058`) | Strict typecheck; 30 tests; production build. Tests exercise odd/even pattern priority, side limits, cached results, language aliases and retry after read failure. | Ardia loaded actual English pattern asset: hyphenation [2,6], dictionary [3,6], pagination [3,4,6]; Add menu opened/closed, no page errors. | Independent runtime-parity and frontend gate review. |

| `type/letters.ts` (`eb135e8`) | Strict typecheck; 30 tests; production build; exact emitted-runtime parity. | Ardia checked long-s, case calming, quotes, typewriter replacements and character offsets, z→aa numbering boundary and Greek numerals; Settings opened/closed; no page errors. | READY TO MERGE. |

| `type/greeknames.ts` (`5dd061a`) | Strict typecheck; 30 tests; production build. | Ardia checked author/title lookup, Greek override, missing metadata, Roman chapter conversion, numeral callback and Greek chapter preservation; Add menu opened/closed; no page errors. | Independent runtime-parity review. |

| `type/era.ts` | Strict typecheck; 32 tests; production build. Two tests cover year boundaries/cache, excluded script, isolated dates, dated notes and Gutenberg fallback. | Ardia exercised actual readTxt parser → era classification for early text, cached result after year mutation and modern dated text; Settings opened/closed; no page errors. | READY TO MERGE; exact runtime parity. |

The build retains existing warnings for the PDF vendor URL and large chunks. Legacy root service worker, desktop CommonJS, scripts, and vendored code are outside this source migration.

## Integrated checkpoint

19 production modules converted on `refactor/core-typescript`; 71 source JavaScript modules remain. The full migration is not complete.

- `src/anim.ts`
- `src/icons.ts`
- `src/leaves.ts`
- `src/pagestore.ts`
- `src/textstore.ts`
- `src/turned.ts`
- `src/type/dta.ts`
- `src/type/era.ts`
- `src/type/greeknames.ts`
- `src/type/grounds.ts`
- `src/type/hyphen.ts`
- `src/type/letters.ts`
- `src/type/markup.ts`
- `src/type/md.ts`
- `src/type/ornaments.ts`
- `src/type/rtl.ts`
- `src/type/tei.ts`
- `src/type/txt.ts`
- `src/zip.ts`

Each integrated module passed an independent Council gate. Latest TEI/DTA integration was approved at `08afd164`; independent validation: strict typecheck, 197 tests, production build. Browser checks used synthetic fixtures; they do not establish complete personal-library or mobile reader workflows. Existing PDF.js URL and bundle-size warnings remain.
