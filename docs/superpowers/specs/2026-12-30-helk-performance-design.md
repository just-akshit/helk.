# Helk Performance & Old-Laptop Optimization Design

**Date:** 2026-12-30  
**Status:** Draft for review  
**Scope:** Sub-project A — Zero-visual-loss performance optimizations across frame scheduling, page/book-open pipelining, GPU/RAM texture budgeting, and an automatic adaptive motion guard for older laptops.

---

## 1. Goal

Make Helk open books, turn pages, and animate smoothly on an **M2 8GB MacBook Air/Pro** *and* older/lower-VRAM laptops — **without sacrificing visual quality** at rest or on capable GPUs.

## 2. Non-goals

- No permanent visual downgrade on capable hardware (M2/Apple Silicon keeps full 2× Retina sharpness, MSAA, cloth/leather relief, and shaders).
- No changes to IndexedDB schemas (`folio-library`, `folio-pages`, `folio-text`), sync protocol, or book look/themes.
- No premature bundling/splitting changes that alter `dist/sw.js` offline behavior.

---

## 3. Architecture & Four Optimizations

### 3.1 On-Demand Animation Loop (`src/main.ts`)
Currently `frame(tms)` schedules `requestAnimationFrame` unconditionally every tick (`src/main.ts:1974`), waking JavaScript 60–120 times per second even when `dirty === 0` and nothing is moving.

- **Idle sleep:** Only schedule the next `requestAnimationFrame` when `busy === true`, `this.dirty > 0`, or `this.pending` is waiting to open.
- **Light-only timer:** When the scene is otherwise idle and only a candle/rain light needs periodic flicker (`lightFps`, 15–30 Hz), schedule a single `window.setTimeout` for the exact interval (`1000 / lightFps`) to call `invalidate()` rather than spinning `requestAnimationFrame` at 120 Hz.
- **`invalidate()` wake-up:** Calling `invalidate()` sets `this.dirty = Math.max(this.dirty, 2)` and ensures a `requestAnimationFrame` loop is armed if sleeping.
- **Visual impact:** Zero. Identical pixels, dramatically lower idle CPU/GPU wakeups and battery heat.

### 3.2 Animation-Priority Page Scheduling (`src/pages.ts`, `src/reader.ts`)
Currently `pages.ts` queues neighbor page decodes (`r+1`, `r+2`, `l-1`, `l-2`) immediately alongside the current spread, competing on the main thread while the 3D book-open or page-turn animation is running.

- **Immediate spread first:** During `opening` or `turning` phases, only decode/upload the currently visible spread (`l`, `r`).
- **Deferred neighbor pre-warm:** Queue `r+1`, `r+2`, `l-1`, `l-2` only after the turn/open animation settles (via a short idle/micro-yield), so page-turn motion stays fluid and the *next* turn is already warm in memory.
- **Visual impact:** Zero. Same full-resolution pages, smoother open & turn animations.

### 3.3 8GB Unified-Memory & Low-VRAM Texture Budget (`src/pages.ts`, `src/shelf.ts`)
An 8GB unified-memory Mac shares RAM between macOS, Tauri WebView, PDF.js decoding, and WebGL textures. Hitting swap causes multi-hundred-millisecond freezes.

- **Tighter page-texture cap on ≤8GB / Power-Save:** In `pages.ts:evictPages()`, keep `6` page textures (current spread + 1 neighbor spread either side) when `navigator.deviceMemory <= 8` or Power-Save is enabled, instead of `10` (`~18 MB` each → saves `~72 MB` GPU/RAM per open book).
- **Off-screen shelf cover eviction:** In `shelf.ts`, dispose `coverTex` (re-setting `coverState` cleanly so it reloads on scroll back) when a book's distance from the selected shelf position exceeds `9` volumes, keeping GPU memory flat even in 200+ book libraries.

### 3.4 Automatic Adaptive Motion Guard (`src/perf.ts`) + Optional Power-Save Toggle
Pure, unit-tested helper `src/perf.ts`:

- **Motion-only downscale fallback:** Tracks an exponential moving average (`emaMs`) of frame intervals *only during active motion* (`busy === true`, ignoring idle gaps).
  - Default `pixelRatio`: `Math.min(window.devicePixelRatio || 1, 2)` (unchanged).
  - If `emaMs > 28` (sustained `< 35 fps` during motion), step `pixelRatio` down to `Math.min(dpr, 1.25)` **only while moving**.
  - The instant motion settles (`busy === false`), restore full `Math.min(dpr, 2)` and render one crisp final frame (`this.invalidate()`).
  - Fast GPUs (M2 when not swap-bound) never trigger the guard and stay at full 2× Retina 100% of the time.
- **Optional "Battery / Old Laptop Mode" toggle (`Settings` in `src/ui-panel.ts`):**
  - Persisted in `localStorage['helk.powerSave']` (`'1'` / `'0'`).
  - When enabled manually, locks `pixelRatio` to `Math.min(dpr, 1.25)`, caps `lightRate` at `15`, and uses the `6`-page texture budget.

---

## 4. File Boundaries

- `src/perf.ts` *(new)* — Pure `MotionGuard` state machine (EMA frame-time tracking, hysteresis thresholds, `pixelRatio` target calculation, `isLowMemoryDevice()` helper).
- `src/main.ts` — On-demand `requestAnimationFrame` sleep/wake, `lightFps` timer, `MotionGuard` integration, and `powerSave` preference wiring.
- `src/pages.ts` — Defer neighbor pre-warm until settled; tighter `6`-page eviction cap under low-memory / `powerSave`.
- `src/shelf.ts` — Evict distant `coverTex` beyond `dist > 9` books so large libraries stay lean.
- `src/ui-panel.ts` — Add **Battery / Old Laptop Mode** switch in Settings.
- `test/perf.test.ts` *(new)* — Unit tests for `MotionGuard` hysteresis, snap-back to full DPR at rest, idle-gap ignoring, and `powerSave` override.

---

## 5. Verification

```bash
npm run typecheck
npm test
npm run build
```

- `test/perf.test.ts` verifies:
  - Normal 16ms frames never lower `pixelRatio`.
  - Sustained `> 28ms` motion frames step `pixelRatio` down during motion and snap back to full DPR on settle.
  - Long idle gaps (`> 250ms`) do not pollute the EMA.
- Manual check in `Helk.app`:
  - Confirm idle CPU drops near 0% when shelf/book is still.
  - Open a large PDF and flip pages rapidly — confirm smooth animation and crisp settled text.
