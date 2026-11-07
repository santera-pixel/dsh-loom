# Visual direction — the engineering proposal

Companion to [visual-language.md](visual-language.md), which carries the cited evidence
(perception research, technique catalogue, library survey). This file is the *decision*
document: what we will build, in what order, and what we will refuse to build.

Written 2026-11-07 against `6f6ac86`, before any visual work started.

## 1. Why it looks plain today

Not because it is 2D. Because it has no hierarchy.

Thirteen tabs are built from one primitive: a row with a badge, a bar, a muted count
(`LanguageBars` in `src/client/20-overview.js:94` is the purest example). Everything has
the same weight, so nothing reads as important. The graph is a fixed 900×520 SVG with a
one-shot layout, no pan, no zoom, no depth, and edges at a single 0.5 opacity
(`src/client/60-graph.js:20`). There is no motion, because there is no animation loop.

Two consequences follow, and they set the order of work:

1. **80% of perceived quality is craft** — type scale, spacing rhythm, contrast hierarchy,
   de-emphasis — not dimension. A 3D view on top of a flat hierarchy still looks flat.
2. **The graph is the only view where 3D is even a candidate.** The other twelve views are
   text and numbers; their ceiling is typography and composition, not geometry.

## 2. Constraints that are not negotiable

| Constraint | Consequence |
| --- | --- |
| 14 theme tokens only (`docs/CONTRACTS.md:159`) | No new hex values. Ramps are built with `color-mix()` against `--dsw-alias-brand-primary`; depth with alpha of tokens. This is what makes light and dark both work. |
| Zero runtime dependencies | No three.js unless we vendor it. A hand-written WebGL2 renderer is ~700 LOC and stays inspectable. |
| React via `require('react')`, no JSX | Canvas/WebGL lives behind one `useRef` + `useEffect` component with an explicit lifecycle. |
| Panel runs inside the host shell | We do not own the page. No global CSS resets, no `body` styles, no fonts we cannot fall back from. |
| Electron 44.7.0 (Chromium ~140) | WebGL2 and WebGPU are both present. WebGL2 is the portable floor; WebGPU is an optional later path, never a requirement. Verified by probe, see §6.1. |
| `prefers-reduced-motion` | Every animation has a static end state. Idle rotation is off by default. |

## 3. The ladder — in payoff order

Ship these in order. Each one is independently shippable and the earlier ones make the later
ones look better.

1. **Hierarchy.** A real type scale (11/12/13/15/20/28), three text weights
   (`label-primary`, `label-secondary`, and secondary at 70% alpha for tertiary), and a
   spacing rhythm of 4/8/12/16/24/32. Today there is one text size and one gap.
2. **Composition.** Replace row-lists with composed blocks: hero numbers with a delta,
   a language ribbon (one stacked bar, not eight rows), a sparkline of index history,
   a ranked hotspot list with proportional bars. Rows are the fallback, not the default.
3. **Surfaces and depth.** Three layers: base, layer-1 card with a 1px `border-l1` and a
   soft shadow built from `color-mix(in oklab, var(--dsw-alias-bg-base) 80%, black)`,
   layer-2 for hover/selection. A 1px top highlight line at 6% white on cards is the
   single cheapest "premium" cue in dark UI.
4. **Motion.** Durations 120ms (state), 200ms (enter/exit), 400ms (spatial transitions);
   easing `cubic-bezier(0.2, 0, 0, 1)`. One thing moves at a time. No layout thrash while
   the user pans — this is why the current graph deliberately has no animation loop, and
   that reasoning still holds for the layout; it does not apply to camera motion.
5. **Colour as signal.** `brand-primary` means "this is the thing you are looking at". Label
   colours encode *category*, and only for the 7 labels already mapped. States
   (success/warn/error) never decorate; they mean something.
6. **3D.** Last, and only for the graph.

## 4. The visual language: "Weave"

The product is a loom; use it instead of a generic space/nebula theme.

- **Warp** = the folder hierarchy (vertical threads, fixed). **Weft** = edges (horizontal
  passes, moving). **Threads** = edges, drawn 1px at 35% alpha, brightening to 100% only
  along the selected node's neighbours. Depth comes from fog, not from colour.
- **Graph paper** — a 24px grid at 2–3% alpha — only in spatial views (graph, 3D). It reads
  as a work surface and costs one CSS gradient.
- **Glow is a GPU effect or nothing.** Additive blending in the fragment shader, one pass.
  Never `filter: blur()` over hundreds of DOM nodes.
- **Motion is camera, not layout.** The layout settles once; the camera does the performing.

## 5. The 2D/3D split — the one decision that matters

The evidence (see [visual-language.md](visual-language.md) §1) is consistent: 3D costs
occlusion, foreshortening and label placement, and it loses to 2D on precise tasks like
tracing a path. It wins on overview, separation of dense clusters, and atmosphere.

So we do not replace anything. We split by job:

| View | Job | Why |
| --- | --- | --- |
| **2D force graph** (default) | Working view: trace a dependency, read a label, keyboard-navigate, see every node | Correct and fast; 3D cannot do labels or path tracing well |
| **3D orbit** | Overview and presentation: cluster topology, "what does this codebase look like", screenshots, demos | Extra dimension separates components; atmosphere is the point |
| **Morph 2D ↔ 3D** | The transition itself, 400ms staggered by distance from the selected node | This is the moment that makes the product feel designed |

Hard rules: 3D is never required to complete a task; every 3D affordance has a 2D
equivalent; the camera never moves on its own unless the user started it.

## 6. Renderer spec (zero dependencies)

### 6.1 Capability, measured not assumed

Probed with the same headless Chromium the screenshot harness uses
(`scripts/shots.mjs`, Playwright cache `chromium-1248`), forcing software rendering:

```
webgl2: yes          instanced: yes       floatBlend: yes
webgpu: yes          webgl1: yes          maxTexture: 8192
renderer: ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)
```

Two things follow, and one thing does not. Because a GPU-less run still produces a correct
image, the screenshot pipeline can prove the 3D view works — the 3D tab can be verified
headlessly like every other tab, instead of only by eye. And instanced drawing is available
even on the software path.

What it does **not** prove is that WebGL exists on a customer's machine: I had to force
`--use-angle=swiftshader` myself, and Chromium has deprecated doing that automatically
(see §6.2). That distinction is why the renderer decision below is Canvas2D.

### 6.2 Decision: Canvas2D 2.5D first, not WebGL

The first draft of this section specified a hand-written WebGL2 renderer. The evidence in
[visual-language.md](visual-language.md) §4 changed the decision, and the reasons are worth
keeping because they will be argued again:

1. **WebGL is no longer guaranteed to exist.** Chromium deprecated the *automatic* SwiftShader
   fallback — the documented advice is to expect context creation to fail and "fall back to
   other web APIs such as Canvas2D". My probe above only says WebGL2 works when I explicitly
   force `--use-angle=swiftshader`; it does not say it works on a customer VM.
2. **The perceptual payload is in the camera, not the rasteriser.** Motion parallax (the cue
   Ware & Franck actually measured), size attenuation, depth sorting and fog are all
   achievable in Canvas2D. Instancing buys scale, not beauty.
3. **~120 lines instead of ~510**, for one view, with no capability risk. The SVG view stays
   as the accessible and printable representation either way.

So:

- **Renderer**: one `<canvas>`, Canvas2D, perspective projection over the *existing*
  `layoutGraph` positions. Depth-sorted draw, radius scaled by `1/z`, fog by lerping toward
  `bg-base`, 1px additive-ish edges via `globalCompositeOperation = 'lighter'` at low alpha.
  No post-processing, no bloom, no particles.
- **Layout stays the single source of truth.** 3D is a camera, never a second layout — this is
  the one thing §1 says we must not get wrong, and it also means the 2D and 3D views can never
  disagree about where a node is.
- **Camera**: orbit + dolly by pointer, keyboard parity (arrows orbit, +/− zoom, Tab cycles,
  Esc resets), clamped polar angle so you cannot get lost under the floor. ~120 LOC.
- **Render on demand**: a dirty flag plus a "camera moving" flag; stop the loop ~200ms after
  stillness. No idle rotation, no always-on rAF (battery, and it makes screenshots differ).
- **WebGL2 is a later, capability-gated upgrade** behind the same data interface, if a slice
  ever exceeds what Canvas2D can draw at 60fps. SVG remains the documented fallback below
  ~300 nodes and whenever anything fails to initialise.
- **Accessibility**: the canvas has `role="img"` and an `aria-label` summary; a "table" toggle
  renders the same slice as rows; selection is announced in a live region; with
  `prefers-reduced-motion` the 2D↔3D swap is instant and nothing parallaxes.

## 7. What we will not build

- Bloom soup, chromatic aberration, scanlines, CRT curvature. They read as a demo.
- Idle auto-rotation. It fights reading and it is a vestibular hazard.
- Labels as sprites at every zoom level. One selected label, plus optionally the top-N hubs.
- A 3D view that replaces the 2D one.
- Fancy that costs first paint. The panel must render something useful in under 100ms.
- Per-node DOM elements. Above ~200 nodes, SVG/DOM is a frame-rate tax; that is what the
  canvas path is for.

## 8. Order of work

1. Craft pass (hierarchy, surfaces, spacing) — no new components, purely CSS + the existing
   React tree. Measure with the existing GUI suite plus new screenshot shots.
2. Graph 2D upgrade: canvas renderer, pan/zoom, hover, cluster hulls, neighbour highlight,
   label culling, and the 3:1 dimming floor the current 0.15 opacity fails. This is the
   component the 2.5D camera plugs into — same data, same projection maths.
3. 2.5D orbit mode: one camera over the same layout, Canvas2D, behind a "3D" toggle; the
   2D↔3D swap is a staged ~400ms transition, instant under `prefers-reduced-motion`.
4. Composition pass on the overview and architecture tabs.
5. Motion polish and the reduced-motion audit.
6. Optional, only if a real slice needs it: WebGL2 renderer behind the same interface.

Each step gets evidence shots in `docs/media/` rendered from the shipped bundle, because the
last round proved the GUI fixture can agree with a bug.
