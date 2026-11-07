# Visual language and 3D for Loom's graph panel

Research notes for making the codebase graph view "fancier" — specifically, what evidence exists about 3D for node-link graphs, which rendering techniques are worth their cost, and what is actually implementable under Loom's constraint set (plain ESM, React provided by the host shell, no bundler beyond a concatenator, **zero runtime npm dependencies**).

Scope note: the graph view today is `src/client/60-graph.js` — SVG, fixed `900×520` viewBox, one `<line>` per edge and one `<circle>` per node, a bespoke O(n²/stride) spring layout, no zoom/pan/drag, and the only text is a `<title>`. Everything below is judged against that baseline rather than against a greenfield app.

Claims I could not verify against a primary source are marked **(unverified)**. Numeric line-of-code figures are my own estimates and are marked as such.

---

## 1. What the evidence says about 3D for node-link graphs

### 1.1 The classic positive result, and why it may not apply to us

Ware & Franck (1996) is the paper everyone cites *for* 3D. The actual result is narrower than the citation: they gave subjects abstract graphs and measured the size of graph that could be understood, and found **head-coupled stereo viewing produced a 3× increase**, stereo alone **1.6×**, and head coupling alone **2.2×**. They also found that motion cues mattered more than stereo — every motion condition they tested (head-coupled, hand-guided, automatic rotation) helped ([PDF](https://vislab-ccom.unh.edu/pdfs/TOGGraph_Net.pdf), [DOI](https://doi.org/10.1145/234972.234975)).

The conditions were "fish tank VR": stereo glasses plus real-time head tracking, on a 1000×1000 display. **A laptop panel in a docked panel has neither.** Reading the 3× as "3D helps" and applying it to a 2D screen is the single most common misreading in this literature, and it is exactly the mistake a demo makes.

### 1.2 The same authors walked it back — partly

Ware & Mitchell's follow-up is literally titled "**Reevaluating** stereo and motion cues for visualizing graphs in three dimensions" ([DOI](https://doi.org/10.1145/1080402.1080411)), and the 2008 paper covers the 3D graph case more carefully ([DOI](https://doi.org/10.1145/1279640.1279642)). I could not read either abstract (ACM DL blocks automated access), so I will not paraphrase their conclusions. What I can report is the direction the later literature takes from them: McGuffin et al. summarise Ware & Mitchell 2008 as finding **path tracing less error-prone in 3D than in 2D** ([arXiv:2207.11586](https://arxiv.org/abs/2207.11586)).

So the "3D is always worse" folklore is also wrong. The interesting question is not 2D-vs-3D but *which task*.

### 1.3 Where 3D demonstrably loses

St. John et al. (2001) give the cleanest functional split, from two block-shape and four terrain experiments: *"distortions inherent in 3D displays hamper judging relative positions, whereas the integration of dimensions in 3D displays facilitates shape understanding"* ([DOI](https://doi.org/10.1518/001872001775992534)). Concretely:

- **Shape / identification / mental rotation** → 3D's extra dimension helps (you see one object, not a projection of it).
- **Relative position** — is A above B, is this node nearer than that one, how far apart are these two — → perspective foreshortening and occlusion actively hurt.

For a codebase graph, almost every task a developer actually performs is a relative-position task: *which module is this function in*, *what does this file import*, *is this class near the layer boundary*. That is the St. John failure mode, not the shape-recognition win.

### 1.4 The hyperbolic case study: 3D as a *space*, not a *layout*

Munzner's H3 is the strongest genuine argument for a third dimension, and it is not an argument for 3D *rendering* of a flat graph. Its premise is geometric: hyperbolic 3-space has exponentially growing volume, so a tree laid out in it can show exponentially more nodes at readable size than a plane. Children sit on a hemisphere around the cone mouth, hierarchies of **>20,000 nodes** were laid out with focus+context and "minimal visual clutter", and non-tree links are drawn only on demand ([paper page](https://graphics.stanford.edu/papers/h3/), [DOI](https://doi.org/10.1109/INFVIS.1997.636718); extended in [IEEE CG&A 1998](https://doi.org/10.1109/38.689657)).

Two lessons transfer even if we never implement hyperbolic geometry:

1. The win came from **a layout space whose capacity grows**, not from the perspective camera.
2. The win required **aggressive abstraction**: prune subtrees, hide non-tree edges by default, one focus at a time. The 3D was the excuse for the abstraction.

The counter-evidence is that hyperbolic/focus+context tree browsers did not obviously beat ordinary ones in user studies (Kobsa 2004, [PDF](https://www.ics.uci.edu/~kobsa/papers/2004-InfoVis-kobsa.pdf) — cited from the abstract listing only, **findings (unverified)**; likewise Pirolli, Card & van der Wege 2001, [DOI](https://doi.org/10.1145/365024.365337), **findings (unverified)**). Spatial memory in 3D virtual environments has also been studied directly (Cockburn & McKenzie 2002, [DOI](https://doi.org/10.1145/503376.503413); **specific findings (unverified)**).

### 1.5 Where 3D genuinely wins for *us*

- **Path tracing, under motion.** The one task where 3D has measured better, provided the view rotates ([McGuffin et al. 2022](https://arxiv.org/abs/2207.11586), preregistered n=34 in VR, error rates lower in 3D than 2D even against 2D-style edge routing). Their second study (n=12) found VR and physical 3D printouts equivalent — so the effect is about the *spatial structure*, not the headset.
- **Separating components.** When a repo graph has 40 disconnected clusters, an extra dimension is free separation; any 2D layout has to fight for it.
- **Overview and orientation.** "Where am I in this codebase" is a shape task, which is the St. John case where 3D helps.
- **Presentation.** A still or a short loop for a README, a talk, a landing page. Nobody traces a call path in a hero image.

### 1.6 The split this implies

| Task | Mode | Why |
|---|---|---|
| Exact neighbourhood of a selected node | 2D | relative-position judgement; St. John |
| Trace a path A→B | 2D (3D only as an optional rotating mode) | McGuffin is the only positive result and it required motion |
| Compare two subtrees / two metrics | 2D, small multiples | Tufte; comparison needs a stable frame |
| Reading labels | 2D, screen-space | text must not be foreshortened or occluded |
| Overview of the whole graph, cluster topology | 3D allowed | shape task; separation of components |
| Depth/scale atmosphere, "flying in" | 3D allowed, must be skippable | presentation, not analysis |
| Anything a keyboard/screen-reader user must do | 2D DOM, always | see §4.5 |

The product rule: **3D is a camera, not a layout.** Keep one graph model, one layout engine, and let the camera be perspective or orthographic. The moment the *positions* depend on which mode you are in, the two views stop being comparable and users lose their mental map.

---

## 2. Rendered techniques that actually ship

### 2.1 What we do today, and its real cost

`layoutGraph()` in `src/client/60-graph.js` runs a degree-weighted spring relaxation: circular seed placement, `iterations = count > 250 ? 40 : 90`, repulsion sampled every `stride = count > 160 ? 3 : 1` node, `push = (k*900)/(d*d)`, edge rest length `70 + 40/(1+degree)`, soft wall clamp 24 px inside the viewport. Then React creates one `<line>` and one `<circle>` per element.

Two cost centres, neither of them the physics:

- **Pair count.** n=500 → ~125k distance checks per iteration, ~11M per layout at 90 iterations. n=2000 with stride 3 → ~27M at 40 iterations. Both are tens to hundreds of milliseconds *once* — acceptable, but only because it runs once.
- **DOM count.** 2,000 nodes + 4,000 edges = 6,000 SVG elements, reconciled by React on every selection change. This is the ceiling, and it arrives an order of magnitude earlier than the pair count. A "fancier" 2D view that animates the layout at 60 fps in SVG will die at a few hundred nodes; do not go there.

### 2.2 Instancing and batching (the only technique that changes the ceiling)

WebGL2 exposes instanced drawing as core (`drawElementsInstanced`, [MDN](https://developer.mozilla.org/en-US/docs/Web/API/WebGL2RenderingContext/drawElementsInstanced)) — in WebGL1 it needs the `ANGLE_instanced_arrays` extension. The rule that matters architecturally: **one draw call per visual style**, not per object. Nodes of all five of our classes are one instanced draw with a per-instance colour attribute; edges are one instanced draw with a per-instance `a→b` attribute pair. At that point the CPU cost per frame is building one `Float32Array`, and it stops scaling with element count in any way you will notice below ~10⁵ elements.

If we stay on SVG/Canvas2D instead, the analogous move is the opposite of batching: draw the *static* graph once to an offscreen bitmap and only re-render the moving part. That is what makes Canvas2D viable at all for a few thousand elements.

### 2.3 Lines are the hard part

GPUs draw thin lines badly: `gl.LINES` has implementation-defined width (1 px in practice), and the widths/joins you want are not available. The shipping technique is **edge expansion on the CPU** — turn each edge into a 2-triangle quad with `a`, `b`, `dir`, `length`, `width` and expand in the vertex shader. Cost: ~40 lines of shader + a per-edge 6-vertex instanced quad. This is why a "simple" graph renderer is not simple, and why nobody writes one from scratch casually.

At our scale (hundreds to low thousands of edges, 1 px hairlines) the honest option is `gl.LINES` or a 1-px expanded quad, both drawn opaque-ish with depth test off for edges and additive-ish blending for overlap density — the "many thin bright lines on black" look is exactly what additive blending is good at.

### 2.4 Shapes, glow, anti-aliasing

- **SDF circles.** A quad plus `if (length(uv) > 1.0) discard;` gives a perfectly smooth circle at any zoom, no tessellation, no texture. ~15 lines. This is strictly better than triangle-fan spheres and is what most modern point-cloud/graph renderers do.
- **Glow / bloom.** A real bloom is 3–4 passes (threshold, downsample, blur, composite) plus two FBOs and a resize path — ~120 lines and it costs fill rate on integrated GPUs. A cheaper 90% of the effect: draw a second, larger, low-opacity SDF disc per selected node. **Recommendation: fake it per-node; skip the post-process.**
- **MSAA vs FXAA.** MSAA comes free with `antialias: true` on the context and costs bandwidth, not code. FXAA costs a full-screen pass and shader code. For hairline lines MSAA is the one that helps, and it is one flag. Take MSAA; do not write FXAA.
- **Depth cueing instead of a bloom pass.** Fog is one multiply in the fragment shader and it does more for legibility in 3D than glow does.

### 2.5 Layout: force-directed in 3D, and the acceleration that makes it scale

Fruchterman & Reingold is the canonical formulation ([DOI](https://doi.org/10.1002/spe.4380211102)); it generalises to 3D by adding the z component to the same repulsion/attraction terms — the algorithm does not care about dimensionality. What changes is that the wall/centring term must become a sphere or a soft box, and that "cooling" matters more because 3D has more room to oscillate.

The O(n²) repulsion is what stops this at ~2k nodes. **Barnes–Hut**: subdivide space into cells, split a cell into 8 subcells when it holds more than one particle, and treat distant cells as a single body — cost drops to O(n log n) ([Barnes & Hut 1986](https://doi.org/10.1038/324446a0)). d3-force's implementation is the reference to read: quadtree, the classic `theta` ratio test (default **0.9**) for "is this cell far enough to collapse", strength default −30, plus `distanceMin` ([docs](https://d3js.org/d3-force/many-body)). In 3D the same idea needs an octree, i.e. ~120 more lines than the quadtree version.

ForceAtlas2 is worth reading for the *aesthetic* parameters rather than the asymptotics — it is the layout that made Gephi graphs look like Gephi graphs ([Jacomy et al. 2014](https://pmc.ncbi.nlm.nih.gov/articles/PMC4051631)), and its lin-log attraction and "strong gravity" mode are the difference between a hairball and a legible picture.

### 2.6 LOD, culling, label culling

At our scale, frustum culling is not worth the code (the driver does it). What *is* worth it:

- **Label culling by depth and by collision.** Labels are the actual cost. A label budget (n ≈ 15–30 visible) chosen by selection > hover > degree > shortest screen-space distance, is ~60 lines and is the single biggest legibility win available. Do it in 2D screen space after projection, never in world space.
- **Two LODs of the same node:** SDF disc when small, disc + ring + glyph when large. One `if` in the fragment shader.
- **Edge decimation by weight** — draw the top-k edges by weight when the camera is far, all of them when near.

### 2.7 Billboards vs true spheres; depth cues

On a dark technical canvas, **billboards win**: a sphere's shading is 20 lines of fake lighting for information nobody asked for, and at 4–7 px on screen (our current radii are 3.5 px for File, 5 px otherwise, 7 px selected) the two are indistinguishable. What sells depth is not geometry but:

- **size attenuation** by 1/z,
- **fog** (colour → background with distance),
- **opacity falloff**,
- and one *strong* foreground cue: the selected node's neighbourhood at full opacity, everything else at 0.15 — which we already do in 2D.

Faked depth-of-field (blur by |z − focus|) is tempting and expensive; on a 1-px-line aesthetic it mostly reads as a rendering bug. Skip it.

### 2.8 Motion

Animation is where "fancy" is cheapest and where it is easiest to make the product feel broken. Rules that survive contact with users:

- **Ease, don't linear.** One `cubic-bezier(.22,.61,.36,1)`-equivalent in JS, 180–260 ms for small transitions, 400–600 ms for camera moves.
- **One thing moving at a time.** Layout settles, *then* the camera moves, *then* labels fade in. Two simultaneous animations read as jank.
- **Staged 2D↔3D morph.** Interpolate the camera's projection (perspective factor 0→1) and z (0→layout z) rather than swapping scenes; the user keeps the mental map. Animated transitions in statistical graphics are an active research area ([Heer & Robertson 2007](https://doi.org/10.1109/TVCG.2007.70539)) — I did not verify the specific comprehension claims, so treat "staging helps" as **(unverified)** design intuition, not a finding.
- **Never auto-rotate by default.** It is the first thing reviewers love and the first thing users turn off; it also violates reduced-motion expectations (§3.5).
- **Animate on demand only.** A 3D view that renders continuously burns battery for a static picture; drive the loop from a dirty flag plus an "is the camera moving" flag.

### 2.9 Reference implementations worth reading

| Project | Stack | Licence | What to steal |
|---|---|---|---|
| [Obsidian graph view](https://obsidian.md/help/plugins/graph) | **(unverified)** | proprietary | The *settings model*: Filters / Groups / Display / Forces, plus a time-lapse. Users tune the force sim; we expose none of it. |
| [3d-force-graph](https://github.com/vasturiano/3d-force-graph) | three.js + d3-force | MIT | Sensible defaults for a 3D force graph; also proof that three.js is the whole dependency |
| [sigma.js](https://github.com/jacomyal/sigma.js) | Canvas/WebGL | MIT | "thousands of nodes and edges" is the target it was built for; its renderer split is the architecture to copy |
| [deck.gl GraphLayer](https://visgl.github.io/deck.gl-community/docs/modules/graph-layers/api-reference/layers/graph-layer) | WebGL2 | MIT | The **declarative graph stylesheet** + GraphEngine separation (layout/styling/interaction as separate concerns). Note it now lives in deck.gl-community, described as "semi-maintained". |
| [@cosmograph/cosmos](https://github.com/cosmograph-org/cosmos) | WebGL (luma.gl) | **CC-BY-NC-4.0** | GPU layout+render in one. Licence is **non-commercial** — cannot be vendored into an MIT plugin |
| [ForceAtlas2](https://pmc.ncbi.nlm.nih.gov/articles/PMC4051631) | — | — | Parameter choices that make a hairball legible |
| Neo4j Bloom / Kumu / Gephi 3D | **(unverified)** | — | Cited as product reference only; I did not verify their stacks or licences |

---

## 3. Perceptual and artistic principles with sources

### 3.1 Tufte, and the counter-argument

Tufte's data-ink ratio and his dismissal of "chartjunk" are the default aesthetic of technical UIs ([The Visual Display of Quantitative Information](https://www.edwardtufte.com/books/), 1983/2001). Viégas & Wattenberg's counter-position is the one that licenses a *beautiful* graph view: artistic data visualization pursues engagement and aesthetics as legitimate goals, not only analysis ([DOI](https://doi.org/10.1007/978-3-540-73257-0_21)).

The useful synthesis for us: **Tufte governs the analytical view, Viégas & Wattenberg govern the presentation layer.** Glow, fog and slow camera drift are fine on an overview that exists to make someone want to look; they are chartjunk on the view where a developer is counting imports.

### 3.2 Bertin, Gestalt, and what they mean for a graph

Bertin's visual variables (position, size, value/lightness, texture, colour, orientation, shape) and their properties — position is the only variable that supports *quantitative* comparison, which is why the layout carries the meaning and colour must not ([*Semiology of Graphics*](https://www.esri.com/en-us/esri-press/browse/semiology-of-graphics), **(unverified URL)**).

Gestalt grouping is the lever we are not pulling. Proximity, similarity, continuity and closure are what let a viewer see "these 30 nodes are the HTTP layer" without reading a legend ([Wagemans et al. 2012](https://doi.org/10.1037/a0029333)). Concretely:

- **Hulls around clusters** (convex hull or a soft alpha shape, drawn as one translucent path) exploit *closure* and do more for comprehension than any amount of node colouring. ~80 lines of 2D.
- **Edge bundling** exploits *continuity* to turn 4,000 crossing edges into ~40 readable flows: hierarchical edge bundling ([Holten 2006](https://doi.org/10.1109/TVCG.2006.147)) needs a hierarchy (we have one — folders/modules) and is genuinely implementable as curved paths through control points derived from the tree; force-directed bundling ([Holten & van Wijk 2009](https://onlinelibrary.wiley.com/doi/abs/10.1111/j.1467-8659.2009.01450.x)) is prettier and much harder.
- **Similarity** is already used (five node classes by colour); the failure is that it is *hue only* (§3.3).

### 3.3 Colour

Normative floor, all AA:

- Text contrast **4.5:1**, large text 3:1 — [WCAG 1.4.3](https://raw.githubusercontent.com/w3c/wcag/main/guidelines/sc/20/contrast-minimum.html).
- **Graphical objects** (our nodes and, arguably, edges) **3:1** against adjacent colours — [WCAG 1.4.11](https://raw.githubusercontent.com/w3c/wcag/main/guidelines/sc/21/non-text-contrast.html). Note this binds the *dimmed* state too: 0.15 opacity on a dark background is well under 3:1, which is a real (currently shipping) accessibility defect.
- Flashing: nothing more than **three flashes in any one second** — [WCAG 2.3.1](https://raw.githubusercontent.com/w3c/wcag/main/guidelines/sc/20/three-flashes-or-below-threshold.html).

Hue-only encoding fails for up to **8% of men and 0.5% of women** of Northern European ancestry (red-green deficiency), and the standard recommendation is a palette whose colours differ in **lightness and saturation as well as hue** — Wong's eight-colour set is the canonical one ([Wong 2011](https://www.nature.com/articles/nmeth.1618)). The Okabe–Ito palette is the same family; the widely reproduced hexes are `#E69F00 #56B4E9 #009E73 #F0E442 #0072B2 #D55E00 #CC79A7` plus black (**hex values (unverified)** — I could not reach the canonical page).

**Perceptual uniformity.** Interpolating or stepping through sRGB hue produces uneven lightness steps. OKLab/OKLCH is the modern fix — a perceptual LCh space now in CSS Color 4/5 and Photoshop's default gradient interpolation ([Bottosson 2020](https://bottosson.github.io/posts/oklab/)). Practical recipe for a dark UI:

1. Fix L per role (background ≈ 0.18, muted ≈ 0.55, primary ≈ 0.75, highlight ≈ 0.92 in OKLCH).
2. Fix chroma per role (C ≈ 0.02 for structure, 0.10–0.15 for data).
3. Vary **hue** across the five node classes only, and additionally vary **shape** (circle/diamond/square/ring/hex) so colour is never load-bearing alone.

Our current palette is entirely harness CSS variables (`--dsw-alias-brand-primary`, `--dsw-alias-state-success-primary`, …). That is the right call for theme-consistency, and it constrains us: we cannot add an eighth hue without breaking the theme. Shape + lightness is therefore mandatory, not optional.

### 3.4 Typography and density

Dense technical UI rules that actually matter here: one type scale (11–13 px UI, 10–11 px labels), tabular/monospace numerals for counts, labels with a solid backdrop rather than an outline (halos disappear on busy areas), and a hard label budget. At 5 px node radii, on-node glyphs are noise; put text in screen space next to the node with a leader line only when needed.

### 3.5 Motion and accessibility

`prefers-reduced-motion: reduce` means remove or replace non-essential motion; MDN explicitly calls out that "animations such as scaling or panning large objects can be vestibular motion triggers" ([MDN](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/@media/prefers-reduced-motion)). Baseline since Jan 2020, with a per-OS switch (Windows 11: Accessibility → Visual Effects → Animation Effects). In practice:

- reduced-motion ⇒ no auto-rotation, no camera fly-in, no continuous layout animation; transitions become ≤80 ms crossfades or instant.
- Also honour WCAG 2.2.2 (pausable moving content) and 2.3.1 (flash limit) for anything ambient, e.g. a "pulse" on the selected node.
- Provide a pause control for any continuously animating view, even if reduced-motion is off.

### 3.6 Where the "generative" look comes from, and where to stop

The aesthetic vocabulary is small and each item has a specific technical origin:

- **Noise fields** — Perlin's improved noise ([DOI](https://doi.org/10.1145/566570.566636)).
- **Flow fields / curl noise** — divergence-free vector fields, which is what makes particles look like smoke rather than rain ([Bridson et al. 2007](https://doi.org/10.1145/1275808.1276435)).
- **Voronoi / organic tessellation** — cluster regions that look grown rather than drawn; a Voronoi diagram of cluster centroids clipped to a hull edge.
- **Shader gradients** — cheap (one fragment shader), and the least risky of the lot.
- **Particle systems** — data-as-dust; beautiful, and conveys nothing.

Galanter's definition is the useful guardrail: generative art is any practice using a *system*, and its quality lives on an order↔disorder continuum where the interesting work exhibits **both** — measured as "effective complexity" ([Galanter 2003](http://www.philipgalanter.com/downloads/ga2003_paper.pdf)). A pure random particle field is low effective complexity; a rigid grid is low effective complexity; a force-directed graph with real structure plus a little organic surface is high. That is the argument for organic *edges* — Voronoi hulls, bundled curves, fog — and for **structure-preserving** decoration only.

Artists worth holding as calibration, not as templates: Casey Reas / Processing (rule-based systems, restrained palettes), Ryoji Ikeda (data as strict, monochrome geometry — the closest existing analogue to a codebase graph), Refik Anadol (data sculpture; the opposite pole, maximum spectacle). No citation needed beyond noting they are reference points for *restraint*: Ikeda's work is the one that says "less, but exact".

---

## 4. Feasibility under our constraint set

### 4.1 Minimum viable zero-dependency WebGL2 renderer

WebGL2 is OpenGL ES 3.0, Baseline since September 2021, available in Chrome 56+, Firefox 51+, Safari 15+, Edge 79+ ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/WebGL2RenderingContext), [caniuse](https://caniuse.com/webgl2)). Nothing in a graph renderer needs more than ES 3.0.

| Part | Lines (est.) | Notes |
|---|---|---|
| Context creation + capability probe + fallback | 40 | must fail *gracefully* — see 4.2 |
| Shader compile/link/attribute plumbing | 60 | boilerplate, no library needed |
| Matrices (perspective, lookAt, multiply) | 60 | 4×4 Float32Array math; we need three matrices |
| Node pass: instanced quad + SDF circle, size attenuation, fog | 70 | one draw call, per-instance pos/radius/colour |
| Edge pass: instanced expanded quads (or `gl.LINES`) | 80 | per-instance a/b/width/source-colour |
| Camera: orbit/pan/zoom, inertia, clamped polar angle | 80 | pointer events; this is UX code, not GL code |
| DPR/resize/visibility handling | 30 | `devicePixelRatio` changes with zoom ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/Window/devicePixelRatio)) |
| Context-loss/restore | 30 | rebuild buffers from the model, cheap |
| Label layer (DOM or 2D overlay) | 60 | do not render text in GL |
| **Total** | **~510** | plus the existing force sim, which stays |

That is a **serious but not crazy** amount of code — roughly 40% of the current client bundle, for one view. The reason to say no is not that it is impossible; it is that every line of it is code we must maintain forever with no upstream to fix it.

### 4.2 Risks that decide the design

| Risk | Evidence | Mitigation |
|---|---|---|
| **No GPU at all** (VM, RDP, blocked driver) | Chromium *deprecated* the automatic SwiftShader (CPU) WebGL fallback: "'WebGL context creation will soon fail instead of falling back to SwiftShader… Please test and handle WebGL context creation failure and fall back to other web APIs such as Canvas2D" ([Chromium docs](https://chromium.googlesource.com/chromium/src/+/main/docs/gpu/swiftshader.md)) | Feature-detect at mount, render the **existing SVG view** on failure. We already have the fallback built — this is our biggest asset |
| **Context loss** (GPU reset, driver update, tab suspend, laptop switch to dGPU) | `webglcontextlost` is a normal, expected event; simulate with `WEBGL_lose_context` ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/HTMLCanvasElement/webglcontextlost_event)) | `preventDefault()` on lost, rebuild buffers on `webglcontextrestored`; all state lives in JS, so rebuild is trivial |
| **Fill rate on integrated GPUs** | 900×520 at DPR 2 = 1.87 Mpx; a bloom chain multiplies that | cap DPR at 2, no post-process, MSAA only |
| **HiDPI correctness** | CSS px ≠ device px ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/Window/devicePixelRatio)) | size the drawing buffer by `dpr`, CSS size by layout; listen for `matchMedia('(resolution: …)')` changes |
| **Energy / fans** | continuous `requestAnimationFrame` on a 3D scene is a known battery drain | render on demand: dirty flag + "camera moving" flag; stop the loop after ~200 ms of stillness |
| **Accessibility regression** | a GL canvas is opaque to AT | §4.5 |
| **Vestibular harm from camera motion** | scaling/panning large objects is an explicit vestibular trigger ([MDN](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/@media/prefers-reduced-motion)) | `prefers-reduced-motion` branch: no orbit drift, no fly-in, ≤80 ms fades |
| **Electron/Chromium specifics** | the Harness runs a Chromium shell; same GPU stack as Chrome | nothing exotic needed; avoid `willReadFrequently` (it forces a CPU-side canvas in Chrome's 2D path — the attribute exists precisely to trade GPU acceleration for cheap `getImageData`, [Chrome](https://developer.chrome.com/blog/canvas2d/)) — irrelevant for WebGL, but a trap if we mix a 2D overlay |

### 4.3 Alternatives, with numbers

| Option | Bundle cost | Quality ceiling | Risk |
|---|---|---|---|
| **Zero-dep WebGL2** | 0 bytes vendored, ~500 LOC ours | High (instancing, SDF, fog) | Every bug is ours; no docs/community |
| **Vendor three.js** | `three@0.160.0` = **658 KB min / 166 KB gzip**, MIT, 0 deps ([bundlephobia](https://bundlephobia.com/api/size?package=three@0.160.0)); npm latest 0.187.0 | Highest | 9× the current 75 KB client bundle, in a repo whose stated contract is zero runtime deps; plus an update treadmill we have no process for |
| **Canvas2D pseudo-3D ("2.5D")** | 0 bytes, ~120 LOC | Medium: no real occlusion, no AA on circles without tricks, but perspective + depth cueing + sorting works | Trivially portable, works on every machine, and 98% of canvases on the web are already Canvas2D ([Chrome](https://developer.chrome.com/blog/canvas2d/)) |
| **Keep SVG, add polish** | 0 | Low for 3D, high for 2D | The 6,000-element ceiling stays |

Note what the numbers say: three.js alone, already gzipped, is **2.2× the size of our entire unminified client bundle** (166 KB vs 75 KB) — to solve a problem we can solve with ~500 lines. And the Canvas2D route gets us *most of the visual impression* of depth — size attenuation, fog, occlusion-by-sorting, a slow orbit — for a fifth of the WebGL effort, with **no capability risk at all**.

### 4.4 Recommendation

**Do 2.5D in Canvas2D first; treat WebGL2 as a later, capability-gated upgrade; do not vendor three.js.**

Reasoning, in order of weight:

1. The evidence (§1) says the *layout* and the *task split* matter far more than rasteriser quality. A Canvas2D perspective view with fog and billboards delivers the perceptual cues that ware-1996 actually measured (motion parallax) without a GPU dependency.
2. The Chromium fallback deprecation means WebGL is not universally available in the environment we ship into; a 3D view that hard-fails on a VM is worse than a 3D view that is 20% less pretty.
3. Our SVG view stays as the accessible, printable, screenshot-friendly representation — which is exactly what §1.6 says we must keep anyway. The 3D view is therefore *additive*, and the product degrades gracefully by construction.

Phasing: (a) 2D polish — labels, hulls, zoom/pan, edge bundling by module hierarchy; (b) 2.5D camera on the same layout, Canvas2D, behind a "3D" toggle; (c) only if usage justifies it, a WebGL2 renderer behind the same data interface.

### 4.5 What a 3D view must do for accessibility

- **Never the only representation.** The graph needs a text/DOM equivalent — a tree or table of nodes and edges, or the existing list view — because a canvas has no accessible content. WCAG 1.1.1 requires a text alternative for non-text content ([1.1.1](https://raw.githubusercontent.com/w3c/wcag/main/guidelines/sc/20/non-text-content.html)).
- **Keyboard parity.** Every camera operation needs a keyboard equivalent: arrows to orbit, +/- to zoom, Tab to cycle nodes, Enter to select, Esc to reset. Orbit-only-with-mouse is a WCAG 2.1.1 failure.
- **Focus visibility.** Focus ring at ≥3:1 against both the node and the background (1.4.11 again).
- **Reduced motion** (§3.5) must be a hard branch, not a nicety.
- **Announce selection** via a live region ("Selected: `parseGraph`, 12 edges") so screen-reader users get the graph's state without seeing it.
- **Do not trap the pointer** in the canvas; no drag-only interactions.

---

## What NOT to do

These all look superb in a demo and are unusable in a developer tool:

1. **Auto-rotating the graph on load.** Unreadable while it moves, nauseating for vestibular-sensitive users, and it makes every screenshot different. Ship a still; let rotation be an explicit gesture.
2. **Bloom + DOF + chromatic aberration stacked.** Turns 1-px hairlines into mush; destroys the 3:1 contrast the edges need.
3. **Hue-only node classes.** Five categories, five hues, no shape/lightness difference — unreadable for 8% of male users, and unreadable in a screenshot printed greyscale.
4. **Dimming non-neighbours below 3:1.** We do this today at 0.15 opacity. It reads as "empty canvas" on a dim laptop screen.
5. **Perspective as the default camera for path tracing.** Foreshortening is the documented failure mode (St. John). If 3D path tracing matters, the camera must *rotate* (McGuffin) — which brings back rule 1's problem.
6. **Parallax star-field backgrounds and particle dust.** Encodes nothing, costs fill rate, and signals "tech demo".
7. **Animated layout on every interaction.** Re-running the spring sim on selection destroys the user's spatial memory; freeze positions and animate only the camera/highlight.
8. **Force-atlas with no damping, published as a product feature.** A sim that never settles means the user can never click a node that stays put.
9. **Text rendered in WebGL.** Blurry, inaccessible, impossible to select or translate; use DOM or a 2D overlay.
10. **A 3D view as the *only* view.** Doubles the maintenance surface and removes the fallback that makes 3D safe to ship.
11. **Vendoring a 200 KB+ library for one panel** in a repo whose contract is zero runtime dependencies.
12. **Loading-spinner-on-first-paint while the sim runs.** Settle the layout before first reveal, or animate it in once — don't show a hairball mid-explosion.

---

## Recommended direction

1. **One layout, two cameras.** Keep `layoutGraph` as the single source of positions; 3D is a perspective camera over the same coordinates. Positions never depend on the mode.
2. **2D stays the analytical surface**: labels, selection, neighbourhood, path tracing, print/screenshot. No decoration there.
3. **3D is an overview/presentation mode**: whole-graph topology, cluster separation, slow parallax, fog. Opt-in toggle, never the default, never auto-rotating.
4. **Render 2.5D in Canvas2D**: perspective projection, depth-sorted billboards, size attenuation, fog to background, additive thin edges. ~120 LOC, zero dependencies, works on a VM.
5. **WebGL2 later, behind a capability probe**, with the existing SVG as the documented fallback — Chromium already stopped guaranteeing WebGL.
6. **Palette from harness CSS vars**, plus shape per node class and an OKLCH lightness ramp; never hue alone.
7. **Gestalt over colour**: translucent hulls per module, edges bundled along the folder hierarchy, label budget of 15–30 chosen by selection > hover > degree.
8. **Motion contract**: eased, staged, one thing at a time; `prefers-reduced-motion` collapses everything to ≤80 ms fades; no ambient animation without a pause control.
9. **Accessibility is the deliverable, not the fallback**: DOM tree equivalent, keyboard camera, live-region announcements, 3:1 on every state including dimmed.
10. **No new dependencies.** 500 lines of ours beats 166 KB of three.js for one panel, and the licence/upkeep risk is zero.
