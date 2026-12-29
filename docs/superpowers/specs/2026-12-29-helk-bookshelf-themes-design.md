# Helk Interactive Bookshelf, Themes & Lighting Design

**Date:** 2026-12-29  
**Status:** Draft for review  
**Scope:** Original 3D bookshelf atmosphere, theme engine, per-book spotlighting, tactile interactions, zoom-out bookcase view, and theme-paired reading lights.

## 1. Goal

Give Helk an original, tactile 3D bookshelf experience that blends ancient library character with calm modern craft — distinct from upstream Folio v1.0.5 rather than copying it.

Every book lives inside a physical, warmly lit space with a focused spotlight that responds to browsing and selection, backed by three signature new atmospheres (**Roman Travertine**, **Retro Amber**, **Ancient Archive**) alongside the existing **Plaster**, **Black**, and **Book Colour** modes.

## 2. Non-goals

- No Dither theme or placeholder slot for it (the user will add that separately later).
- No changes to the reader typesetting engine, IndexedDB book/note schemas, or sync wire format.
- No third-party runtime dependencies beyond the existing Three.js stack.
- No copying of upstream Folio v1.0.5 bookcase assets or textures.

## 3. Themes (Architecture & Visual Identity)

Themes are declarative presets defined in a new focused module `src/themes.ts` that coordinates wall palette (`src/palette.ts`), shelf material (`src/shelfdeco.ts`), ambient/spotlight color & falloff (`src/stage.ts` / `src/roomlight.ts`), and lamp/candle hardware (`src/lampshow.ts`).

Existing wall modes remain unchanged as defaults so nothing regresses for current libraries.

| Theme Key | Name | Wall / Ground | Shelf / Ledge Material | Trim & Hardware | Spotlight Mood |
| --- | --- | --- | --- | --- | --- |
| `light` | Plaster *(existing)* | `#e6e3db` | None / Painted / Oak / Glass | Existing brass labels | Soft daylight |
| `dark` | Black *(existing)* | `#000000` | None / Painted / Oak / Glass | Existing brass labels | Existing room light |
| `color` | Book colour *(existing)* | Derived from active book | None / Painted / Oak / Glass | Existing brass labels | Existing room light |
| `roman` | **Roman Travertine** | Warm pale travertine `#dfd6c7` with fluted bay shadow gradient | Frosted pale glass ledge or carved travertine slab | Aged bronze strip & fluted pilaster ribs | Crisp warm Mediterranean cone (`3400K`) |
| `retro` | **Retro Amber** | Warm mid-century espresso `#241b15` with subtle analog vignette | Oiled teak/walnut plank | Brushed brass brackets & rounded edge labels | Honey-amber canopy spot (`2600K`) |
| `archive` | **Ancient Archive** | Deep charcoal-espresso plaster `#171411` | Dark aged oak with blackened-steel frame | Slim brass index strips & muted dust-mote glow | Chiaroscuro museum spot (`2800K`) |

### Persistence

- Active theme key is persisted in `localStorage` under `folio.theme` (matching existing `folio.*` compatibility key conventions).
- Invalid or unknown stored theme keys fall back cleanly to `light` (`Plaster`).

## 4. Per-Book Dynamic Spotlight

Instead of flat uniform lighting across the shelf, every hovered, keyboard-focused, or peeked book receives a dedicated soft spotlight cone:

- **Shader-based cone in `src/stage.ts` & book shading:** Track a smoothed target position `spotX`, `spotY`, `spotRadius`, and `spotIntensity` (damped with the existing exponential smoothing pattern).
- **Focus contrast:** The book under the spotlight receives a gentle warm key boost (configurable per theme), while distant books dim subtly (`~0.55–0.85` ambient factor depending on theme; strongest chiaroscuro in `archive`, lightest touch in `roman`).
- **Peek state:** When a book is pulled forward onto the shelf ledge, the spotlight narrows slightly and intensifies to frame the front cover and embossed/gilded spine detail.
- **Reduced motion:** Respects `prefers-reduced-motion` by snapping spotlight/tilt transitions without sweeping beam motion.
- **Performance:** Zero extra shadow maps or per-frame allocations. Spotlight math runs analytically inside the existing stage veil pass and book fragment uniforms.

## 5. Shelf & Book Interactions

Tactile, two-stage physical browsing on both pointer and keyboard:

1. **Hover / Focus (Finger on Spine):**
   - Pointer hover or `←`/`→` moves the spotlight to the book.
   - The book tilts outward ~8–12° from its top edge and slides forward slightly with spring-like damping.
2. **Single Click / `Space` (Peek on Ledge):**
   - Selected book glides forward and pivots slightly toward the camera so the front cover catches the hero spotlight.
   - Shows a minimal caption (title, author, reading progress, note count) without obscuring the 3D scene.
   - Clicking another book smoothly returns the previous one and peeks the new one; clicking empty space returns it to the row.
3. **Double Click / `Enter` / Pull Down (Open to Read):**
   - Lifts the book from the shelf and opens it onto the reading desk using the active theme's surface and light.
4. **Horizontal Drag Reordering (Manual Shelf Order):**
   - Dragging a book sideways slides it smoothly between neighbors with live displacement/settling rather than teleporting.
5. **Interactive Lights on the Shelf:**
   - Clicking the visible candle/lamp toggles it on or off (triggering the existing live smoke curl shader when extinguished).
   - Scrolling or vertical drag over an active light adjusts beam cone warmth/width via existing lighting settings.
6. **Zoom Transition (Shelf ↔ Bookcase):**
   - Scroll wheel with modifier (`Ctrl`/`Cmd`), trackpad pinch, `-` key, or the top-left bookcase toggle smoothly pulls the camera back into the multi-tier **Bookcase / Alcove** view.

## 6. Theme-Paired Lighting Fixtures

Replace the single generic chamberstick / banker's / chimney silhouettes with theme-paired assets (keeping the existing live WebGL flame and smoke shaders in `src/lampshow.ts` and `src/lights.ts` so flicker, draughts, and smoke curls stay live):

| Light Slot | Roman Travertine (`roman`) | Retro Amber (`retro`) | Ancient Archive (`archive`) |
| --- | --- | --- | --- |
| **Candle** | *(no selection yet — travertine pedestal dropped)* | **Selected:** Fluted smoked-amber borosilicate votive on brushed-brass plinth | **Selected:** Blackened-iron & smoked-brass ribbed scholar's lantern with raw tallow pillar |
| **Oil / Hearth** | *(no selection yet — terracotta lucerna dropped)* | **Selected:** Ribbed amber glass & spun-brass hurricane table lamp | **Selected:** Heavy smoked-glass & blackened-brass apothecary vessel with flat wick |
| **Desk / Reading** | **Selected:** Carved travertine arc base + patinated bronze dome shade | **Selected:** Walnut-and-brass stem lamp with curved amber glass bell shade | **Selected:** Articulated blackened-steel architect's lamp with faceted bronze hood & dimmer |
| **Bookcase Overhead** | Recessed downlights inside carved stone arch bays | Mid-century brass canopy spots above each bay | Miniature museum track spotlights with subtle dust motes |

*(7 of 9 concept-sheet fixtures selected by the user; travertine pedestal candle and terracotta lucerna were dropped.)*

### Implementation Approach (Procedural Three.js)

- Default `light`, `dark`, and `color` modes continue to use the existing `assets/light/*.webp` sprite cards unchanged.
- The three new theme-paired lighting suites (**Roman Travertine**, **Retro Amber**, **Ancient Archive**) are built as **procedural 3D Three.js meshes** in a new `src/fixtures.ts` module (`LatheGeometry`, `ExtrudeGeometry`, `TubeGeometry`, and `MeshStandardMaterial` / `MeshPhysicalMaterial` for travertine, bronze, blackened steel, walnut, brushed brass, and smoked/amber glass).
- All flames and smoke curls **reuse Helk's existing live GLSL flame & smoke shaders** from `src/lampshow.ts` (`FLAME_VERT` / `FLAME_FRAG` / `SMOKE_VERT` / `SMOKE_FRAG`), mounted at each fixture's wick coordinates.
- Because the fixtures are true 3D geometry, they respond live to spotlight direction, room dimming, camera parallax (Shelf / Desk / Bookcase zoom), and interactive hardware animation (melting beeswax taper height, rotatable brass dimmer dial, tilting architect hood).
- Zero new pre-rendered `.webp` sprite packs are required; optional Blender-authored `.glb` upgrades can swap into the same fixture slot later.

## 7. Zoom-Out 3D Bookcase / Alcove View (Slice 2)

A dedicated module `src/bookcase.ts` renders the zoomed-out library view when the user steps back from the single shelf:

- **Structure:** Organizes existing shelves/groups into architectural bays matching the active theme (travertine arched niches for `roman`, walnut/brass mid-century bays for `retro`, dark oak & blackened steel stacks for `archive`).
- **Navigation:**
  - `↑`/`↓` steps between shelf tiers inside a bay.
  - `←`/`→` moves across bays/bookcases.
  - Clicking a book focuses its tier and zooms into Shelf View on that book.
  - Clicking a bay header strip highlights the whole bay's spotlight and opens it.
- **Lighting:** Theme-paired overhead bay lights tie directly to the active lighting state (`lighting.active`). When the room light is dimmed or a candle/lamp is lit, the bookcase shifts to warm chiaroscuro bay lighting.

## 8. File Boundaries & Modularity

- `src/themes.ts` *(new)* — Pure theme definitions, lookup, validation, and spotlight/material parameters (easy to unit-test).
- `src/palette.ts` — Consume theme wall/foreground definitions from `src/themes.ts` without breaking existing `WALLS` API.
- `src/shelfdeco.ts` — Add travertine, frosted-glass ledge, walnut, and aged-oak bay/shelf styles and brass/bronze trim strips.
- `src/stage.ts` — Add analytic spotlight cone uniforms (`spotPos`, `spotRadius`, `spotIntensity`, `spotColor`) and gentle edge dimming.
- `src/shelf.ts` — Add two-stage hover tilt + single-click peek state, smooth spotlight target tracking, and horizontal drag settling.
- `src/bookcase.ts` *(new, Slice 2)* — Zoom-out multi-tier alcove/bookcase layout, camera pull-back state, and bay hit-testing.
- `src/fixtures.ts` *(new, Slice 2)* — Procedural Three.js 3D builders for theme-paired candle, oil/hearth, desk lamp, and overhead bookcase bay fixtures with named pivot/wick anchors.
- `src/lampshow.ts` — Swap between existing sprite cards (`light`/`dark`/`color`) and procedural Three.js fixtures (`roman`/`retro`/`archive`), reusing the live flame/smoke shaders and adding click-to-toggle hit target.
- `src/ui-panel.ts` — Add theme picker swatches in the existing Light & Room popover (no cluttered new chrome).
- `test/themes.test.ts` *(new)* — Unit tests for theme lookup, persistence fallback, spotlight math/clamping, and peek state transitions.

## 9. Error Handling & Invariants

- **Offline-first:** All theme textures and fixture sprites are local static assets; zero external network requests.
- **Graceful fallback:** Fixture construction uses pure procedural geometry with no external asset downloads; default modes retain existing local `assets/light/*.webp` cards.
- **No data loss:** Existing `folio-library`, `folio-pages`, `folio-text` IndexedDB databases and `folio.*` settings remain compatible.
- **Frame-rate safety:** All spotlighting is analytic in existing shader passes; dust motes (in `archive`) are capped and disabled under `prefers-reduced-motion`.

## 10. Verification

### Automated (every slice)
```bash
npm run typecheck
npm test
npm run build
```

- Unit tests in `test/themes.test.ts` verify:
  - Every theme key resolves to valid hex colors, positive spotlight radius, and valid intensity range.
  - Unknown stored theme keys fall back to `light`.
  - Spotlight target damping converges smoothly and respects reduced motion.
  - Two-stage hover → peek → open → close transitions never leave a stuck book.

### Manual visual check
- Switch between `Plaster`, `Black`, `Book colour`, `Roman Travertine`, `Retro Amber`, and `Ancient Archive` — confirm walls, shelf ledges, trim, and spotlight mood update smoothly.
- Hover spines (pointer + keyboard) — confirm spotlight tracks and book tilts without jitter.
- Single-click peeks the book on the ledge; double-click/`Enter` opens it onto the desk with the same theme.
- Toggle candle/lamp directly on the shelf — confirm flame extinguishes with live smoke curl.
- Zoom out to Bookcase view (Slice 2) — confirm bays match the active theme and clicking any book zooms cleanly into Shelf view.

## 11. Delivery Slices

1. **Slice 1 — Theme Engine, Per-Book Spotlight & Two-Stage Interaction**
   - `src/themes.ts`, `src/palette.ts`, `src/shelfdeco.ts`, `src/stage.ts`, `src/shelf.ts`, `src/ui-panel.ts`, `test/themes.test.ts`.
   - Ship Roman Travertine, Retro Amber, and Ancient Archive on the existing shelf with smooth per-book spotlights and hover/peek/open interactions.
2. **Slice 2 — Zoom-Out 3D Bookcase / Alcove View & Procedural 3D Fixtures**
   - `src/bookcase.ts`, `src/fixtures.ts`, camera transition, interactive on-shelf light toggle/dimmer, and theme-paired Three.js candle/lamp/oil fixtures wired into `src/lampshow.ts`.

## 12. Warm & Artistic Extras (Saved for Later)

Deferred backlog ideas to give Helk a warm, artistic, soothing feel without cluttering the reader:

- **Atmosphere & Light:**
  - Drifting dust motes confined to the active spotlight/lamp cone.
  - Optional time-of-day window light wash synced to the local clock (cool morning → golden afternoon → candlelit night).
  - Soft shadow-casting architecture (arched window or Venetian-slat rays across the bookshelf wall).
  - Subtle heat shimmer / breathing light flicker cast onto nearby spines from ribbed-amber glass and smoked lanterns.
- **Curated Shelf Props (optional bookends / shelf rests):**
  - *Roman Travertine:* alabaster bowl, bronze bookmark on the ledge, miniature travertine plinth/bust.
  - *Ancient Archive:* brass magnifying glass, small hourglass (gentle reading timer), folded archival folio box.
  - *Retro Amber:* ceramic espresso cup (faint steam while reading), brass bookend, small trailing potted plant.
- **Tactile Paper & Reading Rituals:**
  - Physical silk bookmark ribbons (burgundy, forest, ochre, raw linen) hanging beneath books on the shelf.
  - Minimal embossed *ex-libris* inside-cover bookplate stamped with library name / reading dates.
  - Gently worn spines with slight height/lean variation and metallic gold-leaf glint as the spotlight passes.
  - Optional session companion on the desk corner: slowly burning-down candle or incense stick with a thin smoke curl.
- **Gentle Ambient Soundscape (opt-in, ultra-minimal):**
  - Single quiet toggle beside the dimmer: soft rain on leaded glass, distant fireplace crackle / library room tone, and subtle foley (paper turn, book sliding off oak, brass lamp click).
- **Quiet Hours & Transitions:**
  - Dim-the-room focus fade when opening a book (shelf falls into warm twilight, desk lamp stays lit).
  - Calm, weighted camera glide from alcove → open book.
  - Whisper of analog film grain in `retro` and muted chiaroscuro vignette in `archive`.
