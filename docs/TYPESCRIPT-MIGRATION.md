# TypeScript migration evidence

Scope: first-party `src/**/*.js`, migrated one production module at a time. Runtime behavior and vendor sources remain unchanged. Tests live in `test/`. Strict type checking covers TypeScript while remaining JavaScript stays included with `allowJs` until its migration.

| Module | Verification | Browser evidence | Council |
| --- | --- | --- | --- |
| `type/grounds.ts` | Strict typecheck; 28 tests; production build. Golden coordinates cover parchment rules and title frame. | Ardia temporary localhost tab: actual Pdf writer generated 31 operations, zero lost numbers; Settings opened/closed; no page errors. | Type-erased JS exactly matches original; independent checks approved. |

The build retains existing warnings for the PDF vendor URL and large chunks. Legacy root service worker, desktop CommonJS, scripts, and vendored code are outside this source migration.
