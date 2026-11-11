# Loom 1.5, release claims

Every line below is a claim a user can check. Each one names the evidence that
backs it, so a reviewer can refute it by running one command. Claims that could
not be backed were cut before release, not softened.

## 1. Indexing accepts the folders people actually have

- **Claim.** Any absolute folder path indexes, including names that start with a
  dot or an underscore, contain spaces or non-ASCII characters, or are long
  enough that the derived project id would overflow. Two absolute paths are
  still refused on purpose: a root inside Loom's own store (section 9), and a
  folder with no indexable file in it, which the preview names as such.
- **Evidence.** `tests/index-flow.mjs` (64 checks) indexes `.dotrepo`, `_team`,
  `My Repo 项目`, a 70-character name and a name with spaces; `slugOf()` trims
  the slug to `[a-z0-9]` ends and `projectIdFor()` caps it at 55 characters.
- **Claim.** A root is inspected before it is committed: the form shows the file
  count, the language mix, a sample of paths and any warnings, and refuses to
  submit a root that cannot be indexed.
- **Evidence.** `GET /dsh-loom/projects/inspect?root=…` (`src/host/85-routes.js`),
  `inspectRoot()` in `src/host/40-walk.js`, `RootPreview` in
  `src/client/20-overview.js`, `tests/index-flow.mjs` (inspect is side-effect
  free: two `/status` reads around it are identical).
- **Claim.** A refusal names the path, the reason and the fix.
- **Evidence.** `tests/index-flow.mjs` asserts each message contains the path and
  a hint (`use the full path, for example C:\work\src`, `check the folder name,
  or pick one with the folder preview`, `index the project folder itself, not a
  file inside it`).

## 2. Hostile trees are reported, never fatal

- **Claim.** A junction or symlink that points back into the tree is detected and
  reported as `symlink loop: points back into <path>`; the walk does not hang.
- **Evidence.** `tests/battle.mjs` creates a real junction with
  `cmd /c mklink /J` and asserts the run finishes, the reason names the loop, and
  the file count is unaffected.
- **Claim.** Nesting deeper than 32 levels is reported per folder and the files
  above the limit are still indexed.
- **Evidence.** `tests/battle.mjs` builds a 40-level tree.
- **Claim.** A folder that cannot be read, and a file deleted while the walk is
  running, are reported per entry; neither aborts the run.
- **Evidence.** `tests/battle.mjs` denies read access with `icacls` and deletes
  files ahead of the walker's cursor.
- **Claim.** A tree larger than the file cap stops at the cap with a warning that
  names the count and the last file walked, not an error.
- **Evidence.** `tests/battle.mjs` indexes 3,000 files with `maxFiles: 500`;
  `scripts/battle-scale.mjs` does the same with 100,000 files.

## 3. Nothing is dropped silently

- **Claim.** Skipped entries, extractor errors, run warnings and truncation are
  persisted with the project and shown in the panel.
- **Evidence.** `normalizeProjectEntry()` in `src/host/30-store.js` copies
  `skipped`, `extractorErrors`, `warnings` and `truncated`; `publicProject()`
  returns them; `ProjectDetail` in `src/client/20-overview.js` lists the warnings,
  a collapsible "N entries left out of this index" with a reason per file, and a
  collapsible list of files whose extractor threw (the file node stays, the
  symbols do not). `tests/battle.mjs` asserts the counts survive the save.

## 4. The panel is a shell, not a page of tabs

- **Claim.** The top bar shows the project name, root, node/edge counts and
  freshness, and switches projects without losing the current tab.
- **Claim.** `Ctrl`/`Cmd`+`K` opens a command palette over tabs, projects and
  actions; arrows move, `Enter` runs, `Escape` closes and returns focus.
- **Claim.** `1`–`9` switch tabs, except while typing in a field.
- **Claim.** List and detail panes load as skeletons, so a slow fetch shows the
  shape of what is coming instead of a spinning circle.
- **Claim.** Every inspector rail is resizable and its width survives a reload
  within the session: the search source, trace paths, architecture routes, ADR
  history and graph inspector. The Overview rail is a language summary, not an
  inspector, and does not take a handle.
- **Evidence.** `tests/gui.mjs` (100 checks) drives all of the above through the
  real client bundle in jsdom, including the switcher's mid-switch skeleton, the
  run-progress bar's `aria-label`, the palette's filter and focus restore, and
  `sessionStorage['loom.rail.width']`.

## 5. Overview leads with the graph

- **Claim.** The Overview hero is the project's real graph on a sphere: the
  loaded slice (600 nodes by default, and the sphere says so), with the five
  files holding the most symbols labelled, and a rail derived from the payload
  (density, languages, hotspots, largest file by symbol count, freshness), no
  invented numbers.
- **Evidence.** `src/client/22-hero.js`; `tests/visual.mjs` (74 checks) asserts
  every number the rail shows exists in the payload, the sphere is unit-length
  and deterministic, and the projection is identity at yaw/pitch 0.
- **Claim.** It renders on Canvas2D with the device pixel ratio capped at 2,
  draws once under `prefers-reduced-motion`, and falls back to a static SVG when
  no 2D context exists.
- **Evidence.** `tests/visual.mjs`; `docs/media/overview.png`.

## 6. The graph is a camera

- **Claim.** Fit-on-load frames any node count; the wheel zooms at the cursor;
  dragging pans; clicking a node inspects it; arrows, `+`, `−`, `0` and `T` work
  from the keyboard; the zoom percentage is shown and `Fit` resets the view.
- **Claim.** A label is dropped when its box would touch a box already placed,
  so names do not overlap; selected, hovered and then the ten highest-degree
  nodes get their boxes first.
- **Claim.** 6,000 nodes stay usable: the slice lays out in about 0.7 s and a
  frame costs about 3 ms of canvas commands (19 ms with rasterisation in
  Chromium).
- **Evidence.** `tests/visual.mjs` (fit, zoom anchor, box collision, a
  6,000-node layout budget of 1,500 ms against a measured 0.6-0.7 s),
  `tests/gui.mjs` (canvas, tools, click-to-inspect), `scripts/bench-graph.mjs`
  (frame times, 51.5 fps for 6,000 nodes at a 1400x880 canvas).

## 7. A second view, not a second renderer

- **Claim.** The 2.5D view orbits with drag and arrow keys, fades with depth and
  occludes far edges; `Top` returns to the 2D tab: it zeroes the orbit, fits the
  camera and switches back to the flat painter, so the canvas is the 2D view.
- **Evidence.** `projectGraph()` in `src/client/58-graph-math.js` is the identity
  at yaw/pitch 0; `tests/visual.mjs` asserts that identity; `docs/media/graph-3d.png`.

## 8. Motion is a token, not a habit

- **Claim.** Every transition uses the motion tokens, animates only transform and
  opacity, and collapses to 1 ms under `prefers-reduced-motion`.
- **Evidence.** `tests/visual.mjs` scans every `transition:` line for
  `var(--loom-dur-fast)` and `var(--loom-ease)` and rejects any other animated
  property.

## 9. The store cannot be talked into leaving its directory

- **Claim.** A project id that is not a safe folder name is rejected before it
  reaches the filesystem; a root inside Loom's own store is refused; a relative
  root is refused.
- **Evidence.** `tests/security.mjs` (41 checks), `tests/index-flow.mjs`
  (traversal, store and store-parent cases).

## 10. The suite is the contract

- **Claim.** `npm test` builds the plugin and runs every suite; a failure in any
  suite fails the command.
- **Evidence.** `tests/run.mjs` discovers `tests/*.mjs`, runs each in its own
  process, and exits non-zero if any suite recorded a failure (it does not stop
  at the first one, so a run reports every broken suite at once).
