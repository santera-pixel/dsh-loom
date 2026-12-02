# Loom internals, contracts for contributors and agents

This file is the seam documentation. If you add an extractor, a tool, a route or
a tab, the shapes below are what the rest of the plugin already assumes.

## 1. Repository layout and the build

```
src/host/NN-name.js      host half, concatenated in filename order
src/client/NN-name.js    client half, concatenated in filename order
build.mjs                concat + node --check → lib/index.js, lib/client.js
tests/*.mjs              node:test-free suites driven by tests/harness.mjs
```

**Every host part is a plain script in one module scope.** Consequences:

- No `import`/`export` inside `src/host/10-…` … `src/host/85-…`; all `node:`
  imports live in `src/host/00-imports.js`, all exports in
  `src/host/99-exports.js`.
- `function` declarations are hoisted, so a part may call a function defined in
  a later part, but **never at module top level**, only from inside a function
  body that runs after load.
- `const`/`let` are in the temporal dead zone until their part runs, so a later
  part may not reference an earlier file's `const` at top level either. Keep
  top-level statements to `function`, `const` literals and `Map`/`Set`
  initialisers that reference nothing from other parts.
- The same rules apply to `src/client/*.js`, except the whole client half is the
  body of a factory whose only import is `require('react')`.

Client parts use the instrument palette in §7, and the host's
`--dsw-alias-bg-base` for the page backdrop. `tests/smoke.mjs` fails the build
if the bundle reads any other `--dsw-*` token.

## 2. Graph model

Node labels (28), the `kind` an extractor emits must be one of these:

```
Project Package Folder File Module Section Class Struct Interface Trait Enum
Type Function Method Field Variable Constant Macro Decorator Route Channel
Table Process EnvVar Resource Chart Image Branch
```

Edge types (36 accept any of these in `relations[].type`):

```
CONTAINS_FOLDER CONTAINS_FILE DEFINES DEFINES_METHOD IMPORTS CALLS CALL_REFERENCE
USAGE INHERITS IMPLEMENTS OVERRIDE DECORATES RAISES THROWS WRITES DATA_FLOWS
HTTP_CALLS GRPC_CALLS ASYNC_CALLS EMITS LISTENS_ON HANDLES SPAWNS CONFIGURES
INFRA_MAPS CONNECTS_TO DEPLOYS DEPENDS_ON REFERENCES_FILE MENTIONS TESTS
TESTS_FILE SIMILAR_TO SEMANTICALLY_RELATED FILE_CHANGES_WITH HAS_BRANCH
```

**Qualified name**: `<projectId>.<path segments without extension>.<scope…>.<name>`.
`src/a.js` + scope `['Wizard']` + `cast` → `<project>.src.a.Wizard.cast`.
Dots inside a segment become `_`.

**Ids** are content-addressed, never sequential:
`n_<sha1(project|label|qname)[0:20]>`, `e_<sha1(type|from|to)[0:20]>`.

**Node shape**: `{ id, label, name, qname, file, line, endLine, parent, props }`
(`file` is project-relative posix; `line`/`endLine` 1-based, `endLine` inclusive).

**Edge shape**: `{ id, type, from, to, line, props }`.

`LoomGraph` API used by everything else: `addNode`, `addEdge`, `getNode`,
`resolveNode(ref)` (qname → id → unique bare name), `nodesNamed`,
`nodesInFile`, `files`, `outgoing`, `incoming`, `neighbours`, `callers`,
`callees`, `stats`, `toJSON`, `LoomGraph.fromJSON`.

## 3. Extractor contract

An extractor is `extract(text, file) -> { symbols, imports, calls, relations }`
where `file` is the project-relative posix path. Line numbers are 1-based. It
must be pure, synchronous, dependency-free and total: **never throw** on hostile
input (the registry catches, but a caught extractor loses the whole file).

```js
symbols: [{
  kind: 'Class' | 'Method' | 'Function' | … ,  // a node label from §2
  name: 'cast',
  line: 12, endLine: 14,        // inclusive
  scope: ['Wizard'],            // [] for top-level; class name for members
  signature: 'cast(spell)',     // optional, shown in outline
  exported: true,               // optional
  props: { modifiers: ['static'] },  // optional, JSON-safe
}]
imports: [{ specifier: './b.js', line: 1, kind: 'link' | 'import' }] // kind optional
calls:   [{ name: 'helper', line: 14, kind: 'call' | 'construct' }]
relations: [{ type: 'INHERITS' | 'IMPLEMENTS' | 'USAGE' | 'DECORATES' | …, target: 'Base', line: 3 }]
```

Rules:

- `scope` names a symbol declared **in the same file** (`Class`/`Interface`/`Enum`
  become scope owners). The resolver attaches `DEFINES_METHOD` from the owner.
- `relations` are by **name**: the resolver links them to a same-file symbol
  first, then to a globally unique symbol; unresolved ones land in
  `report.unresolvedRelations`. Use them for heritage, JSX component usage,
  decorators, raises/throws, anything that is not a call.
- Do not emit `DEFINES`, `CONTAINS_*`, `CALLS` or `CALL_REFERENCE` yourself; the
  resolver owns those. Calls go through `calls`, not `relations`.
- Never emit a declaration's own line as a call site.

Register a new language in `src/host/44-extract-index.js`
(`EXTRACTORS = { …, python: extractPython }`) and add its extension mapping in
`src/host/40-walk.js` if it is missing.

## 4. Tools

A tool is a plain object registered with `ctx.tools.register`:

```js
{
  name: 'search_graph',
  description: '…when to use it, what it returns…',
  parameters: { type: 'object', properties: { … }, additionalProperties: false },
  output: {
    schema: {},                    // annotation only; the text below is the result
    render(args, value) { return [{ type: 'text', text: '…' }] },
  },
  async execute(args, exec) { await store.load(); return … },
  timeoutMs: 150000,               // optional
}
```

`output.render` is the **only** thing the model sees, the raw value never
reaches it. Render complete facts (ids, counts, paths, and a `Next:` hint), not
a JSON dump, and keep it under a few hundred lines.

## 5. HTTP surface

Node-style handler mounted as a prefix route:

```js
ctx.webServer.register({ kind: 'prefix', path: '/dsh-loom', handler })
// handler(request, response): read request.url, strip the prefix, dispatch
```

Helpers available in `85-routes.js`: `sendJson(response, status, payload)`,
`sendError(response, status, message, code)`, `readBody(request)`. Replies are
**raw JSON** (no `{ok, value}` envelope) and every failure is
`{ error, code }`. Bodies are capped at 256 KB.

Routes that change state are POST only; reads are idempotent GETs. Anything
heavy must go through `loadGraphCached` so a polling panel reuses one graph.

## 6. Client

- `const React = require('react'); const h = React.createElement`, no JSX.
- State lives in the single store (`createStore`) and views subscribe with
  `useStore(store)`. Views are pure functions of the snapshot.
- All user-visible strings are currently English literals; the locale files ship
  for the catalog and for a later translation pass. Do not invent new keys
  without adding them to **both** `locale/en.json` and `locale/zh.json`.
- Slot registration is exactly two calls (panel + sidebar entry), disposed in
  one `ctx.effect`.

## 7. Colour

The board ships its own dark instrument palette, declared once in
`src/client/05-tokens.js`:

| token | value | use |
| --- | --- | --- |
| `--ink` / `--ink-2` / `--ink-3` | #e8edf5 / #98a2b3 / #78828f | primary, secondary, metadata |
| `--panel` / `--panel-2` / `--raise` | #0b0d12 / #0e1118 / #12151d | surfaces |
| `--line` / `--line-2` | 9% / 16% of ink | hairlines |
| `ACCENTS` | magenta, cyan, violet, green, amber, lime, red | one per channel, fixed by meaning |

The page background still starts from the host's `--dsw-alias-bg-base`, so the
board sits inside the shell, but **the board is dark-only**: a light host theme
gets a dark panel inside a light shell. That is the deliberate cost of the
instrument look and replaces the earlier host-token-only rule, which belonged to
the tab UI.

Contrast is measured, not assumed: every ink and accent clears **4.5:1** on every
surface (ink 16.5:1, ink-2 7.5:1, ink-3 4.7:1 at worst, accents 5.3–12.9:1).
`tests/board.mjs` parses the palette out of the stylesheet and fails if a colour
drops below the floor or if the three ink steps stop being distinct.

## 8. Tests

- `tests/harness.mjs` gives `createFakeCtx()` (captures routes/tools/effects,
  exposes `fake.route()`, `fake.tool(name)`, `callRoute(handler, {method, url,
  body})`), `createChecker()` and `waitFor()`.
- Suites import the **built** module: `await import('../lib/index.js')`, then
  reach pure internals through the `internals` export.
- Never touch the real store: set `process.env.DSH_HOME` to a `mkdtemp` directory
  and build fixture repos under `mkdtemp` too, removing both afterwards.
- `npm test` = `node build.mjs && node tests/run.mjs`; `run.mjs` discovers
  every `tests/*.mjs` suite except `harness.mjs`, `run.mjs` and `shots.mjs`,
  so a new suite is picked up as soon as it exists.
- The visual contract lives in `tests/board.mjs` (sphere maths, palette,
  stylesheet promises, one stylesheet in the bundle) and the rendered states in
  `tests/gui.mjs` (jsdom: board, slate, sphere renderer, cards, drawer panels).
  `tests/ingest-ui.mjs` drives the Traces panel the same way — paste, record,
  read the answer — and asserts that every string it renders is a value in
  `locale/en.json` with a translated counterpart in `locale/zh.json`.

## 9. Visual language

One board, one drawer, no tab strip.

### Layout

`.loom-main` is a three-column grid with two rows and named areas:

```
"rail hero side"
"rail cards side"
```

The rail spans both rows (projects, add-project, index run, memory, edge types),
the hero is the sphere, the side column is the totals/languages/health stack, and
the cards row is a three-column grid. The whole main area scrolls; the page does
not. Panels are flex children with `flex: 0 0 auto`, so a long list grows the
board instead of squeezing the panel above it.

- Panels share one head: accent square, tracked uppercase title, count right.
- Every panel has an empty state that says what to do next.
- The board is responsive: three columns above 1280 px, two at 900–1280, one
  below 900, with the rail and side stacking under the hero.

### The sphere

`src/client/20-gl.js` is the renderer and the maths; `30-hero.js` is the
surface around it.

- Points are a Fibonacci shell of the slice (`HERO_MAX_POINTS` 2200), coloured by
  node kind, twinkling from `uTime`; edges are a sparse additive lattice capped
  at `HERO_MAX_EDGES`.
- The core is an additive glow whose brightness follows `uPulse` (a 1.5 rad/s
  sine). It drifts (yaw += 0.0016 per frame) unless the user has dragged.
- Drag orbits, wheel zooms. `HERO_FIT` is shared by the shader and the CPU
  projection, so a click lands on the point under the cursor.
- `prefers-reduced-motion: reduce` stops the drift and the pulse; the sphere is
  still orbitable.
- Sticky tags float over the sphere for the busiest nodes and the largest files.

### The dossier

One drawer (`70-dossier.js`), opened from the top bar or `Escape` to close,
with six panels: Trace, Outline, Schema, ADR, Settings, Traces. The board never
leaves the screen behind it — the drawer is a scrim + panel, not a route.

- Trace pre-fills the selected node's **qualified name** (a bare name resolves
  only when it is unique) and reads the fields at submit, so injected text works.
- Every panel has its own empty state and its own error surface; a failing query
  never blanks the drawer.
- Traces is the surface for `ingest_traces`: paste observed caller → callee
  pairs, one per line, optionally `xN` for the observed count, and an optional
  run label (blank means the host stamps `trace-<ms>`). The panel parses the
  text, refuses an empty or unreadable paste in place without a request, posts
  `{ run?, pairs }` to `POST /projects/:id/traces`, and reports what the host
  actually recorded — `recorded N of M pair(s) under run “…”`, the unresolved
  endpoints, and how many lines it could not read. It never claims a pair was
  recorded that the host did not resolve.
- Traces is the sixth tab, appended after Settings so the `1`–`5` shortcuts and
  the panels they pin keep their positions; `6` opens it. `tests/ingest-ui.mjs`
  drives the whole flow through the built bundle in jsdom.

### Motion

Motion explains state: the sphere's drift and pulse, a status dot, a panel
fading in. Durations stay under 900 ms, transitions never animate layout
properties (the board test asserts this), and everything collapses to 1 ms under
`prefers-reduced-motion`.

### Which renderer runs when

1. **WebGL2** — the sphere, when `getContext('webgl2')` returns a context with
   real shader entry points and both programs compile. This is the intended path.
2. **Canvas2D** — the same geometry drawn with arcs and lines when WebGL2 is
   missing or the shader fails. The canvas records `data-renderer="canvas2d"`.
3. **Text** — when even a 2D context is unavailable, the hero renders its counts
   as text and the rest of the board is unaffected. `data-renderer="text"`.

Verified in the headless Chromium used for the screenshots: WebGL2 reports
`webgl2`, `--disable-gpu` falls back to `canvas2d`, and the board still paints.

## 10. Interface preferences

`loom.prefs.v1` (in `localStorage`) holds four conveniences — the selected
project, the dossier tab, the sphere filter and the spin toggle. It is never a
source of truth: the store remains authoritative for projects, and a missing,
corrupt or unwritable key just means the board opens with defaults. No panel
state that the host owns (settings, index runs, graph data) may be cached there.
