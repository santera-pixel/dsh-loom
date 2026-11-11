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

Client parts may only use theme variables from
`docs/CONTRACTS.md` §7, the smoke test fails the build if a stray `--dsw-*`
token appears.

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

## 7. Theme tokens (the only colours allowed)

```
--dsw-alias-bg-base          --dsw-alias-bg-layer-1       --dsw-alias-bg-layer-2
--dsw-alias-bg-overlay       --dsw-alias-border-l1        --dsw-alias-border-l2
--dsw-alias-brand-primary    --dsw-alias-label-primary    --dsw-alias-label-secondary
--dsw-alias-state-error-primary  --dsw-alias-state-idle-primary
--dsw-alias-state-success-primary  --dsw-alias-state-warn-primary
--dsw-specific-sidebar-fill
```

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

## 9. Visual language

One type scale and one spacing rhythm, declared once in
`src/client/07-design.js` as `--loom-*` custom properties scoped to
`.dsh-loom-panel`. A view names a step, never a pixel.

| token | value | use |
| --- | --- | --- |
| `--loom-fs-display` | 19px | page title, stat value |
| `--loom-fs-title` | 14px | section title |
| `--loom-fs-body` | 13px | body copy |
| `--loom-fs-small` | 12px | meta lines, hints |
| `--loom-fs-micro` | 11px | eyebrows, labels, monospace |
| `--loom-space-1..6` | 4/8/12/16/24/32px | the only gaps and paddings |
| `--loom-dur-fast` / `-base` | 120ms / 180ms | motion |

- Views compose from `PageHead`, `Section`, `Split`, `StatGrid`, `StateBlock`
  and `Legend`; they do not invent their own padding or heading sizes.
- Every tab ships a designed empty state, a loading state and an error state.
- Colours are still the 14 tokens in §7. `tests/visual.mjs` fails on a raw hex
  value anywhere in `src/client`, and on a token outside that allowlist.
- Text contrast floor is 3:1, including labels of dimmed non-neighbours: graph
  labels never drop below 0.62 alpha, checked against both theme extremes.
- Motion animates only `transform` and `opacity`, and is switched off under
  `prefers-reduced-motion: reduce`.

### Graph labels

`visibleLabels()` in `src/client/58-graph-math.js` places label **boxes**, not
one label per screen cell: a name is about 6.4 px per character, so a
28-character name is roughly 180 px wide and two labels in adjacent 76 px cells
would still overlap. A candidate box that touches a placed one is dropped. Order
is selected, then hovered, then the ten highest-degree hubs (their rank comes
from the degree map, not from payload order), then everything else in payload
order. `tests/visual.mjs` checks wide names 80 px apart, short names that touch,
and that a selected or high-degree node wins its space.

`Top` is the flat tab, not a top-down orbit frame: it zeroes the orbit, fits the
camera and switches the painter back with `setMode('flat')`, so
`canvas.dataset.view` reads `flat`. The 2.5D view is entered only through `3D`.

Every inspector rail (`Split` with `resizable`) persists its width under
`sessionStorage`; keys are `loom.rail.width` for the search source and
`loom.rail.graph` for the graph inspector. A rail that only summarises (the
Overview language list) is not resizable.

### The Overview hero

`src/client/22-hero.js` draws the selected project's graph as a sphere: nodes on
a Fibonacci sphere in payload order, the same kind colours as the Graph tab, a
perspective camera that drifts slowly, and satellites taken from
`stats.topFiles` with connector lines that end on the node naming that file.
The stat rail is derived, never hard-coded: density is `edges / nodes`,
hotspots count files at or above 20 nodes, and freshness comes from
`stats.updatedAt`. The hero is Canvas2D with the same DPR cap as the graph; if
no 2D context is available it renders the static `HeroSvg` composition instead.
`tests/visual.mjs` evaluates `heroSpherePoints`, `heroProject`,
`heroSatellites`, `heroMetrics` and `heroKinds` directly, and fails if a rail
number cannot be traced back to the payload.

### Which renderer runs when

One layout, two cameras, and exactly one renderer per screen:

1. **Canvas2D, always.** `getContext('2d')` paints nodes, edges and labels for
   both the flat camera and the 2.5D orbit camera (`drawGraph` / `drawGraph3D`).
   This is the guaranteed path on every platform.
2. **WebGL2, probe only.** `probeWebgl2()` asks for a `webgl2` context,
   requires real `createShader`/`getParameter` entry points, releases it, and
   records the answer as `data-webgl2="yes|no"` on the canvas. Nothing is
   mounted on top of it: Chromium deprecated the automatic SwiftShader
   fallback, and a GPU-less host must not be able to blank the tab. Verified
   both ways, `--disable-gpu` reports `no`, ANGLE/SwiftShader reports
   `yes`, and `data-renderer="canvas2d"` either way with the graph painted.
3. **Static SVG, fallback.** When `getContext('2d')` throws or returns null the
   tab renders `GraphImage`: the same layout as SVG, one line per edge, one
   circle per node, click-to-select.

Bundle cost of the whole visual layer (nine tabs, graph math, camera, 2.5D):
92,759 → 130,110 bytes raw and 22,901 → 32,636 bytes gzip, **+9.7 KB gzip,
zero runtime dependencies**. For scale, three.js alone is ~166 KB gzip.
