# Helk Design Dictionary

A shared vocabulary for describing light, stone, timber, leather, paper, lamps, motion, and calm editorial interfaces when designing **Helk**. Every term maps straight to the physical craft of the 3D bookshelf, reading desk, themes (**Roman Travertine**, **Retro Amber**, **Ancient Archive**), live GLSL shaders, and tactile interactions.

> **How to use this dictionary:** When prompting for a new theme, fixture, shader pass, or interaction, borrow two or three precise words from different sections — one for **light**, one for **surface**, and one for **motion or tone**. Specific nouns beat vague adjectives like "cozy" or "nice."

---

## 1. Light, Shadow & Atmosphere

| Term | Plain-meaning definition | How it shows up in Helk / how to use it in a prompt |
| :--- | :--- | :--- |
| **Chiaroscuro** | Strong, dramatic contrast between bright pools of light and deep, quiet shadows. | The defining mood of **Ancient Archive** — distant spines drop to deep charcoal while the hovered book glows brightly. *Prompt: "Keep the chiaroscuro tight so unhovered spines recede into warm shadow."* |
| **Rim light** | A thin bright edge tracing the silhouette of an object from behind or the side, separating it from the background. | Catches the top corner of a cloth spine, brass dimmer dial, or domed lamp shade against dark plaster. *Prompt: "Add a subtle warm rim light along the blackened-steel edge of the shelf frame."* |
| **Falloff** | How quickly light fades from bright center to shadow as distance increases. | Controls whether a shelf spotlight feels like a tight gallery pin-spot (fast falloff) or a soft room wash (slow falloff). *Prompt: "Give the canopy spot a softer falloff so neighboring spines stay readable."* |
| **Beam cone** | The angled, wedge-shaped volume of light cast downward by a shade, hood, or recessed fixture. | Analytic spotlight cones in `stage.ts` and `booklight.ts` that widen or tighten when you adjust an active lamp. *Prompt: "Narrow the beam cone on peek so the front cover takes center stage."* |
| **Volumetric dust motes** | Tiny floating specks that become softly visible only inside a shaft of light. | Muted, slow-drifting motes inside **Ancient Archive** track-spot beams; never noisy or distracting. *Prompt: "Add sparse volumetric dust motes inside the overhead spotlight cone only."* |
| **Ambient occlusion** | Soft contact darkening inside crevices, corners, and places where two surfaces nearly touch. | Grounds books onto ledges, shelves into fluted pilasters, and brass plinths onto timber so nothing looks pasted on. *Prompt: "Deepen ambient occlusion where the book bottoms rest on the travertine slab."* |
| **Warm key light** | The primary, slightly golden directional light that establishes form, shadow direction, and mood. | The spotlight boosting the active book or opening spread while the rest of the room steps back. *Prompt: "Bias the warm key light slightly from the upper left to reveal the embossed spine."* |
| **Color temperature (Kelvin)** | Measured warmth or coolness of light: lower numbers (`2200–2700K`) read amber/candlelit; mid-warm (`3200–3500K`) reads limestone/gallery; higher (`5000K+`) reads crisp daylight. | **Retro Amber** sits near `2600K`, **Ancient Archive** near `2800K`, and **Roman Travertine** near `3400K`. *Prompt: "Shift the reading desk lamp from 3400K limestone daylight down to 2600K honey amber."* |
| **Vignette** | Gentle darkening toward the outer corners and edges of the frame to hold the eye near the center. | Subtle analog corner falloff in **Retro Amber** and **Ancient Archive** that frames the shelf like a photograph. *Prompt: "Apply a faint warm vignette — never a heavy black border."* |
| **Halation** | A soft, glowing halo that bleeds slightly around very bright highlights, like candlelight on film or smoked glass. | Around candle flames, brass specular glints, and bright edges of gilded foil under a spot. *Prompt: "Give the flame core a restrained amber halation against the dark plaster."* |
| **Caustic** | Dancing ribbons or flecks of light bent and focused through ribbed glass or liquid. | Subtle warm light ripples cast onto timber or paper beside a ribbed amber hurricane shade or borosilicate votive. *Prompt: "Suggest faint ribbed caustics near the base of the smoked-amber votive."* |
| **Dusk wash** | A low, broad atmospheric tint that cools or warms the background plane as ambient light fades. | Shifts the wall ground from bright daytime **Plaster** toward twilight shadows when room dimming increases. *Prompt: "Ease the plaster ground into a warm dusk wash when the desk lamp is dimmed."* |

---

## 2. Architecture & Surfaces

| Term | Plain-meaning definition | How it shows up in Helk / how to use it in a prompt |
| :--- | :--- | :--- |
| **Travertine** | Pale, porous Italian limestone marked with gentle horizontal veins and tiny natural pits. | The signature stone of **Roman Travertine** — pale wall bays (`#dfd6c7`), carved ledges, and the arc desk lamp base. *Prompt: "Use honed pale travertine with subtle horizontal veining and zero glossy glare."* |
| **Fluted pilaster** | A shallow, flat wall column carved with vertical parallel grooves that catch light and shadow stripes. | Architectural bay dividers framing the **Roman Travertine** alcoves and giving flat walls sculptural rhythm. *Prompt: "Frame each bookcase bay with shallow fluted pilasters in pale stone."* |
| **Alcove** | A recessed bay or niche set back into a wall, creating depth and natural shade around what lives inside. | The zoomed-out **Bookcase / Alcove** view where tiers of shelves feel built into a real room. *Prompt: "Pull the camera back into a recessed stone alcove with soft interior bounce light."* |
| **Niche** | A smaller, often arched hollow within a wall meant to shelter a single statue, lamp, or treasured volume. | Recessed overhead bays and arched shadow pockets in **Roman Travertine**. *Prompt: "Carve a shallow arched niche behind the featured reading volume."* |
| **Plinth** | A solid low base or pedestal block that lifts a lamp, vessel, or bust cleanly off the shelf. | Brushed-brass plinth under the **Retro Amber** votive; miniature stone plinth props on ledges. *Prompt: "Seat the votive on a low chamfered brushed-brass plinth."* |
| **Canopy spot** | A compact ceiling- or soffit-mounted directional spotlight tucked beneath a clean round canopy plate. | Mid-century brass canopy spots overhead in **Retro Amber** bays. *Prompt: "Mount one warm brass canopy spot centered over each shelf bay."* |
| **Brushed brass** | Warm golden metal finished with fine, directional satin scratches that soften reflections. | Brackets, rounded edge labels, votive plinth, and dimmer dials in **Retro Amber** and **Ancient Archive**. *Prompt: "Pair dark walnut ledges with satin brushed brass brackets, never mirror chrome."* |
| **Patinated bronze** | Darkened, aged brown-olive bronze with mellow highlights earned through oxidation and handling. | **Roman Travertine** dome shade, shelf trim strips, and bookmark accents. *Prompt: "Use patinated bronze for the dome shade so the metal feels quietly antique."* |
| **Blackened steel** | Matte dark iron/steel treated with oil or wax so it absorbs glare and reads as crisp architectural linework. | Frames, articulated architect's lamp arms, and slim brackets in **Ancient Archive**. *Prompt: "Outline the aged oak shelves with slender blackened-steel frames."* |
| **Oiled walnut** | Rich, medium-dark hardwood darkened with natural oil to bring out warm brown grain and a low sheen. | The primary shelf planks and lamp stems of **Retro Amber**. *Prompt: "Render the shelf plank in oiled walnut with soft satin edge highlights."* |
| **Aged oak** | Deep, weathered oak with pronounced open grain and subdued warmth that swallows stray glare. | **Ancient Archive** shelving and reading surfaces. *Prompt: "Match the dark aged oak desk with blackened-steel corner hardware."* |
| **Smoked borosilicate** | Thick, heat-resistant laboratory glass tinted warm amber or charcoal grey, glowing from within when lit. | Fluted votive cup (**Retro Amber**) and heavy apothecary oil vessel (**Ancient Archive**). *Prompt: "Use thick smoked borosilicate so the wick flame softens into an amber glow."* |
| **Terrazzo** | Composite stone speckled with irregular chips of marble, quartz, or travertine suspended in a matte binder. | Great accent option for coasters, trays, or minimalist **Plaster**-adjacent desk props. *Prompt: "Add a matte pale terrazzo tray with fine limestone flecks beneath the inkwell."* |
| **Plaster ground** | A quiet, matte, chalk-like painted wall surface with micro-texture that holds soft gradients cleanly. | Default **Plaster** mode (`#e6e3db`) and the deep charcoal-espresso plaster of **Ancient Archive** (`#171411`). *Prompt: "Keep the wall a matte plaster ground with delicate roller texture and no banding."* |
| **Espresso wash** | A deep, warm dark-brown tint — softer and more inviting than pure neutral black. | The mid-century wall tone of **Retro Amber** (`#241b15`) and dark archival backgrounds. *Prompt: "Swap pure black for a warm espresso wash so brass and paper stay harmonious."* |

---

## 3. Bookbinding & Print Craft

| Term | Plain-meaning definition | How it shows up in Helk / how to use it in a prompt |
| :--- | :--- | :--- |
| **Cloth weave** | Fine woven linen or buckram threads pressed across a hardcover's boards and spine. | Procedural spine and cover textures that catch raking spotlight softly rather than looking flat. *Prompt: "Give the binding a tight linen cloth weave that shows gently under oblique light."* |
| **Pebbled morocco leather** | Supple goatskin leather stamped with a fine, organic pebbled grain that diffuses warm reflections. | Classic archival spines in **Ancient Archive** and collector editions. *Prompt: "Dress the reference volume in dark oxblood pebbled morocco leather."* |
| **French groove** | The recessed crease running vertically along a hardcover near the spine, letting the board hinge cleanly. | Catches a crisp shadow line and highlight strip on every book spine in Helk. *Prompt: "Accentuate the French groove along the spine hinge when the spotlight rakes across."* |
| **Raised cords** | Horizontal leather-covered ridges across a spine left by the structural sewing cords underneath. | Traditional dividers between title panels on antique spines. *Prompt: "Add five understated raised cords across the spine with warm edge sheen."* |
| **Headband** | The small woven silk or cotton band tucked neatly at the very top (and bottom) of the spine where pages meet the cover. | A jewel-like detail visible whenever a book tilts forward during hover or peek. *Prompt: "Show a striped woven headband tucked inside the spine cap on hover."* |
| **Debossing** | Pressing letters, rules, or an emblem *into* the cover surface so they sit recessed and catch shadow. | Tactile blind-stamped titles and borders on cloth or leather covers. *Prompt: "Use blind debossing for the border rule so it reads through light and shadow alone."* |
| **Gilt foil** | Ultra-thin metallic gold (or brass) leaf stamped onto a spine or cover so it glints briefly as light moves. | Title lettering and subtle ornaments that flash warmly during the peek pivot. *Prompt: "Keep the gilt foil restrained — razor-thin title lines that catch the spot only on tilt."* |
| **Deckle edge** | Rough, naturally feathered, untrimmed paper edges formed in a traditional mold instead of a guillotine blade. | Subtle organic edge texture on artisanal spreads and poetry folios. *Prompt: "Soften the open page margin with a delicate deckle edge."* |
| **Foxing** | Small, scattered warm brown age-spots on older paper caused by trace iron and moisture over decades. | Used sparingly for vintage atmosphere — nostalgia without reducing legibility. *Prompt: "Add a whisper of foxing along the outer corners of the archival paper, never behind body text."* |
| **Laid paper** | Traditional textured paper patterned with faint parallel wire lines visible when raked by light. | Classic book stock feel for reading spreads and endpapers. *Prompt: "Give the reading spread faint horizontal laid paper grain."* |
| **Wove paper** | Smooth, even-grained paper formed on a fine mesh with no visible wire lines. | Crisp, modern editorial reading surface with minimal visual noise. *Prompt: "Use bright matte wove paper for clean, distraction-free long-form typography."* |
| **Shine-through** | The ultra-faint ghost of ink printed on the reverse side of a thin book leaf, signaling real physical paper. | Adds paper translucency when turning or viewing thin leaves against a desk lamp. *Prompt: "Let a whisper of reverse-side shine-through appear when the page lifts."* |
| **Ex-libris** | A decorative bookplate pasted inside the front cover naming the owner or library. | A quiet identity mark when inspecting book metadata or opening a cherished volume. *Prompt: "Place a minimal monochrome ex-libris bookplate inside the front board."* |
| **Commonplace book** | A personal notebook where a reader gathers passages, quotes, margin thoughts, and sketches across many books. | Fits Helk's notes, markers, and highlights as a tactile personal archive. *Prompt: "Frame the notes view like a quiet clothbound commonplace book."* |
| **Colophon** | A brief printer's note at the back of a book listing typeface, paper stock, binding, and edition details. | Ideal inspiration for Helk's book info panel, reading stats, or About screen. *Prompt: "Format book metadata like a calm, centered typographic colophon."* |
| **Endpaper** | The folded sheet glued inside each cover board linking the binding to the text block — plain, tinted, or marbled. | Transitional surface glimpsed as a book opens onto the reading desk. *Prompt: "Use muted sage laid endpapers to bridge the leather cover and cream pages."* |
| **Slipcase** | A snug, open-ended protective box that houses a book (or multi-volume set) with only the spine exposed. | Useful visual cue for collections, series, or boxed archival folios. *Prompt: "Group multi-part editions inside a linen-wrapped slipcase on the shelf."* |

---

## 4. Lamps & Vessels

| Term | Plain-meaning definition | How it shows up in Helk / how to use it in a prompt |
| :--- | :--- | :--- |
| **Lucerna** | An ancient Roman oil lamp — usually terracotta or bronze — with a low saucer body, small handle, and pinched spout for the wick. | Part of Helk's ancient lighting vocabulary alongside stone niches (dropped from the first Roman slice, useful as a future variant). *Prompt: "Reference the low, pinched silhouette of a bronze lucerna for a future Roman hearth lamp."* |
| **Votive** | A small, thick-walled glass or ceramic cup holding a short candle so the flame glows softly through the sides. | The **Retro Amber** candle slot: a fluted smoked-amber borosilicate votive on a brushed-brass plinth. *Prompt: "Place a low fluted amber votive to the right of the peeked book."* |
| **Scholar's lantern** | An enclosed portable reading lantern with slim metal ribs framing glass panes around a candle. | The **Ancient Archive** candle slot: blackened-iron and smoked-brass ribs holding a raw tallow pillar. *Prompt: "Keep the scholar's lantern ribs slender so the live GLSL flame stays clearly visible."* |
| **Hurricane lamp** | A classic table lamp with a tall curved glass chimney that shields the flame from drafts and amplifies warmth. | The **Retro Amber** oil/hearth slot: ribbed amber glass chimney paired with spun brass. *Prompt: "Use a ribbed amber hurricane chimney to spread horizontal warm bands across the spines."* |
| **Apothecary vessel** | A heavy, broad-shouldered glass bottle or jar reminiscent of an old herbalist's shelf, repurposed with a collar and wick. | The **Ancient Archive** oil/hearth slot: smoked-glass vessel with blackened-brass collar and flat wick. *Prompt: "Ground the dark shelf corner with a heavy smoked-glass apothecary vessel."* |
| **Chamberstick** | A short, wide-saucered bedside candle holder with a finger-loop handle for carrying a single taper through dark rooms. | Classic silhouette from Helk's original `assets/light/` sprite family. *Prompt: "Keep the saucer profile compact like a brass chamberstick."* |
| **Architect's hood** | A faceted, pivoted metal shade mounted on an articulated arm that aims light precisely where you work. | The **Ancient Archive** desk lamp: blackened steel arms with a faceted bronze hood that can tilt live. *Prompt: "Angle the architect's hood down toward the open left page."* |
| **Knurled dimmer** | A rotary dial machined with tiny crosshatched ridges so fingers can grip and turn it smoothly. | Interactive brass dimmer detail on Helk's desk lamps; adjusts cone warmth and intensity. *Prompt: "Give the brass dimmer knob crisp fine knurling that catches specular dots."* |
| **Snuff curl** | The delicate ribbon of white-grey smoke that lifts and spirals upward right after a flame is put out. | Rendered by Helk's live `SMOKE_VERT` / `SMOKE_FRAG` shader in `src/lampshow.ts`. *Prompt: "Trigger a slow, wispy snuff curl that dissolves cleanly when toggled off."* |
| **Tallow pillar** | A thick, matte, slightly irregular cream-beige candle inspired by historic animal- or plant-fat wax. | Sits inside the **Ancient Archive** scholar's lantern for authentic period warmth. *Prompt: "Use a matte, slightly uneven tallow pillar rather than glossy plastic wax."* |
| **Beeswax taper** | A tall, slender, honey-toned candle that gently shortens as it burns and gives off a rich golden glow. | Fits **Roman Travertine**, vintage desk scenes, and live height animation in `src/fixtures.ts`. *Prompt: "Let the honey beeswax taper melt gently over long reading sessions."* |

---

## 5. Motion, Camera & Interaction

| Term | Plain-meaning definition | How it shows up in Helk / how to use it in a prompt |
| :--- | :--- | :--- |
| **Parallax** | Near objects shifting slightly faster than distant ones as the camera moves, giving quiet proof of real 3D depth. | True 3D fixtures, books, and fluted bay walls responding subtly across Shelf, Desk, and Bookcase views. *Prompt: "Keep camera parallax gentle — enough to feel volumetric, never seasick."* |
| **Exponential damping** | Smoothing motion by closing a fixed fraction of the remaining gap each frame, producing a silky, natural deceleration. | Used across Helk's spotlight tracking (`spotX`, `spotY`, `spotRadius`) and camera transitions. *Prompt: "Drive the spotlight tracking with exponential damping so it trails the cursor like warm hand movement."* |
| **Spring settle** | A responsive movement that reaches its destination quickly with a tiny, graceful cushion rather than a robotic hard stop. | Books tilting outward on hover and snapping cleanly into place during horizontal drag reordering. *Prompt: "Give the spine tilt a taut, critically damped spring settle with no bouncy overshoot."* |
| **Two-stage peek** | A calm browsing rhythm: first hover tilts the book slightly (*finger on spine*); single click pulls it onto the ledge (*peek*); double click opens it. | Core Helk interaction model letting you inspect covers without immediately leaving the shelf. *Prompt: "Keep the two-stage peek reversible by clicking empty shelf space or pressing Escape."* |
| **Weighted glide** | Movement that feels like real cloth, board, and paper carrying slight physical mass — never snapping or weightlessly zipping. | Pulling a volume forward from a row onto the reading desk. *Prompt: "Make the book pull-out move as a weighted glide rather than a fast UI slide."* |
| **Pull-out pivot** | The hinge-like arc where a book tilts forward from its top edge or pivots slightly toward the camera so its cover catches light. | Both hover tilt (`~8–12°` from the top) and peek pivot facing the hero spotlight. *Prompt: "Pivot the book slightly toward the warm key light as it clears neighboring spines."* |
| **Reduced motion** | Honoring `prefers-reduced-motion` by replacing sweeping pans and beam glides with instant, calm state changes. | Accessibility requirement across spotlight, tilt, peek, and shelf-to-bookcase transitions. *Prompt: "Respect reduced motion by snapping spotlight and book tilt cleanly without sweeping motion."* |
| **Tactile foley** | Quiet, physical micro-sounds inspired by real materials — paper brush, wooden ledge tap, brass click, soft match strike. | Optional future polish pairing physical sound cues with peek, page turn, and lamp toggle. *Prompt: "Keep any tactile foley whisper-quiet and muted by default."* |
| **Hit target** | The invisible clickable/tappable area around an object, often slightly larger than thin geometry for effortless aiming. | Crucial for slender spines, candle wicks, dimmer knobs, and delicate top-bar icons. *Prompt: "Pad the hit target around the brass dimmer dial so pointer dragging feels effortless."* |
| **LOD / zoom alcove** | *Level of Detail* — adjusting geometry, text sharpness, and lighting complexity as the camera zooms out from one shelf to the whole bookcase alcove. | Keeps the multi-tier zoomed-out **Bookcase / Alcove** view crisp and fast with zero stutter. *Prompt: "Simplify spine micro-texture in the zoom alcove LOD while keeping silhouette and rim light sharp."* |

---

## 6. Composition & Visual Tone

| Term | Plain-meaning definition | How it shows up in Helk / how to use it in a prompt |
| :--- | :--- | :--- |
| **Visual hierarchy** | Arranging brightness, scale, contrast, and spacing so the eye naturally lands on what matters first, then second, then third. | Order in Helk: active/peeked book → minimal caption → lit lamp → neighboring spines → wall architecture. *Prompt: "Establish clear visual hierarchy with brightness and position before adding extra text."* |
| **Negative space** | Deliberate, uncrowded empty area around objects so the scene can breathe and feel serene. | Generous plaster wall above the shelf and open desk margins around the reading spread. *Prompt: "Protect generous negative space above the shelf row so the spotlight cone reads clearly."* |
| **Analog grain** | Very fine, subtle film- or paper-like speckle layered lightly over flat gradients to stop them from feeling digital or sterile. | Prevents banding in dark espresso walls and soft spotlight falloff. *Prompt: "Add whisper-thin analog grain over the wall gradient to eliminate digital banding."* |
| **Monochrome engraving / dither** | Rendering tone and shadow using crisp black-and-white stipple patterns, fine hatching, or ordered pixel grids reminiscent of woodcuts and early prints. | Reserved for future **Dither** exploration and classic ex-libris / print accents. *Prompt: "Style the spot illustration like a calm monochrome engraving with open white space."* |
| **Restrained chrome** | Keeping app UI — buttons, bars, borders, badges — quiet, minimal, and out of the way so the books and light stay the hero. | Helk's translucent floating controls and minimal peek caption (title, author, progress, note count). *Prompt: "Use restrained chrome: whisper-thin hairlines, icon-first controls, zero chunky card shadows."* |
| **Editorial calm** | The unhurried visual poise of a finely typeset museum monograph or independent literary journal. | Helk's core design North Star — serene typography, generous margins, warm natural materials, zero clutter. *Prompt: "Aim for editorial calm: fewer elements, sharper alignment, softer contrast."* |
| **Tactile affordance** | A subtle visual cue that quietly invites interaction without needing an instructional tooltip. | A book slightly tilted toward you on hover, a knurled brass knob that glints, or a warm wick awaiting a click. *Prompt: "Signal clickability through tactile affordance — slight tilt and warm highlight — not loud badges."* |
| **Figure–ground separation** | Making the primary subject (*figure*) read unmistakably apart from its surrounding environment (*ground*). | Rim light, ambient occlusion, and slight dimming of background spines keep the active book effortlessly legible. *Prompt: "Strengthen figure–ground separation by dimming the far bays 15% rather than brightening the book."* |

---

## 7. Quick Prompt Cheat Sheet

Copy, tweak, and combine these to ask for future Helk designs with surgical clarity:

1. **New theme mood**
   > *"Draft a quiet twilight library theme on a warm espresso wash plaster ground with aged oak shelves, blackened-steel frames, and a tight 2700K chiaroscuro spotlight with subtle analog grain."*

2. **Lighting & shader polish**
   > *"Refine the beam cone falloff on Roman Travertine so the 3400K warm key light kisses the fluted pilasters, deepens ambient occlusion beneath each book, and adds a faint rim light on patinated bronze trim."*

3. **New desk or shelf lamp**
   > *"Design a procedural Three.js bedside lamp pairing a low brushed-brass plinth, smoked borosilicate shade, and knurled dimmer dial. Keep the snuff curl live via the existing GLSL smoke shader."*

4. **Book cover & spine craft**
   > *"Upgrade close-up peek covers with a finer linen cloth weave, crisper French groove shadow, restrained gilt foil title glint on tilt, and a woven headband visible when the book pivots."*

5. **Interaction & motion feel**
   > *"Tune the two-stage peek so hover gives a weighted glide with a critically damped spring settle, the spotlight tracks with exponential damping, and reduced motion snaps cleanly without sweeping."*

6. **UI & layout restraint**
   > *"Simplify the peek caption for editorial calm: restrained chrome, generous negative space, colophon-style metadata hierarchy, and zero heavy borders competing with the 3D scene."*
