# Changelog

All notable changes to Loom are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.6.1] - 2026-12-03

Three things the board got wrong in use: the sphere breathed instead of moving,
Browse opened a list instead of the system dialog, and the dots only appeared
after the window was resized.

### Fixed

- **The sphere ripples now.** The shell was scaled uniformly by `uBreath`, which
  reads as a static grow-and-shrink. `heroWave()` in `src/client/20-gl.js`
  displaces every point by two sine bands on different axes, so opposite points
  are out of phase and the motion travels across the surface. The vertex shader
  carries the same formula and constants, the edge lattice ripples with it, and
  the Canvas2D fallback uses the same function. Reduced motion cuts the travel to
  45% instead of freezing it.
- **Browse opens the system folder dialog.** `ctx.uiWorkspace.pickDirectory()`
  returns an absolute path, which is what the host needs to index; the browser's
  `showDirectoryPicker()` cannot. The in-panel listing stays as the fallback for
  a host that composes no chooser, and the rail says which one it used — a
  cancel changes nothing, a refusal is reported with its reason.
- **Dots appear on first paint.** The point buffers were uploaded once at mount,
  before the graph arrived, so the loop asked for 900 points from a 500-point
  buffer and drew nothing until a resize re-ran the effect. The buffers are now
  refilled inside the render loop whenever the payload changes.

### Added

- **`tests/first-paint.mjs`** (7 checks) and **`tests/native-picker.mjs`**
  (21 checks), plus 10 new checks in `tests/board.mjs` and 4 in
  `tests/sphere-motion.mjs`. `first-paint` holds the `/graph` answer back in real
  Chromium and compares `bufferData` sizes against `drawArrays` counts; the
  shader constants are parsed out of the source so they cannot drift from
  `HERO_WAVE`.

## [1.6.0] - 2026-12-03

Every surface you touch now does something, the neon is gone, and a project is
picked from a folder list instead of pasted in. The robustness pass behind it
found a guard bypass, an out-of-memory index and a stale-status bug.

### Added

- **Folder picker.** `GET /fs/list` lists directories from the host (the browser
  cannot hand back an absolute path, so the listing has to be server-side), with
  breadcrumbs, arrows/Home/End/Enter, recent roots, a server-side filter and a
  "use this folder" confirm that runs the preview before Index. Hidden folders
  sort last so `src`, `docs` and `tests` are not pushed past the fold.
- **Click-through everywhere.** Top files, health paths, architecture
  packages/routes/hotspots, outline symbols, trace hops and terminal results are
  buttons that open the file, the symbol or the inspector. Copy buttons on the
  project root, snippet source, outline path, peek path, cypher query and
  terminal result.
- **A Traces panel** in the dossier (sixth tab, `6`) that records an observed
  call list through `ingest_traces` and reports unresolved endpoints.
- **`.gitignore` is honoured** by the walker, root and nested, with a
  `respectGitignore` setting and a documented supported subset. Loom's own graph
  no longer indexes its generated `docs/preview/react.js`.
- **`tests/walk.mjs`, `tests/picker.mjs`, `tests/affordances.mjs`,
  `tests/robustness-1.6.mjs`** — four suites, ~290 checks, all driving the built
  bundle.

### Changed

- **New palette** derived from measured developer tools (Linear, Vercel Geist,
  GitHub, JetBrains, Warp, Raycast, Zed, Sentry) in
  `docs/research/palette-1.6.md`: two radial washes, the gradient wordmark, every
  coloured shadow and all six Tailwind defaults are gone. Node kinds are
  re-derived and re-coloured, and hue separation (not contrast between hues) is
  what the suite guards.
- The extractor stage refuses to read a file above `EXTRACT_MAX_BYTES` (8 MB)
  instead of loading it whole, so a repository with a vendored 100 MB `parser.c`
  indexes instead of dying at 4 GB.
- The panel header version now reads `package.json` instead of a hardcoded
  fallback that had drifted to 1.0.1.

### Fixed

- **Store guard bypassed by a UNC alias** — `\\localhost\C$\…`, `\\?\UNC\…` and
  `\\127.0.0.1\C$\…` all named the store and were accepted. `isInside` now folds
  the Windows spellings onto one canonical form before comparing.
- **OOM on a real large repository** — `D:\Pi-Project` died after 246 s at the
  persisted 50 MB cap. With the read cap it indexes at the default heap: 6,494
  files, 69,767 nodes, 198,444 edges, 20 s, 992 MB peak RSS.
- A crashed run left a permanent "indexing" card — `load()` now reconciles
  `status:"indexing"` rows to `error` and says so in the recovery banner. The
  write-back is best effort: a read-only or locked `registry.json` degrades to an
  in-memory correction instead of failing the load and 400-ing every route.
- A store folder that could not be created (a read-only profile, a file where the
  home should be) failed every route with a raw `ENOTDIR`/`EPERM` mkdir string.
  The store now loads empty and answers, writes reject with a sentence naming
  DSH_HOME, and the rail shows the reason instead of looking like a fresh install.
- `load()` ran twice when the panel mounted and the first request arrived
  together, so the recovery note was appended twice and persisted that way. One
  memoised attempt now serves both.
- A self-junction was offered as a folder, and a folder holding only a skipped
  link claimed to be empty. The reason now also names how many files are there.
- The picker painted cyan focus rings and a 9 px chip after the palette landed;
  `.loom-btn` had no focus rule at all and `.loom-form` was used but never
  defined.
- `--ink-4` and the accent fell under 4.5:1 on the two raised surfaces, so no
  text may sit on them now, and the chip hover uses `--bg-3`.

## [1.5.0] - 2026-11-12

Indexing accepts the folders people actually have, hostile trees are reported
instead of fatal, and the panel is rebuilt as a single board with a real 3D
graph at its centre.

### Added

- A folder preview: `POST /projects/inspect` counts files, folds the language
  mix, samples paths and names every reason a root cannot be indexed. The
  add-project panel asks it and refuses to submit a root that would fail.
- The board: a projects rail, a WebGL2 memory sphere (Fibonacci shell of the
  slice, kind colours, pulsing additive core, orbit/zoom/click, sticky tags),
  a totals/languages/health column, and cards for graph, label mix,
  architecture, terminal search, memory pipeline and edge types. Three columns
  above 1280 px, two at 900–1280, one below.
- Canvas2D and plain-text fallbacks for the sphere when WebGL2 is unavailable.
- The dossier drawer: Trace, Outline, Schema, ADR and Settings over the same
  store, with Trace pre-filled from the selected node's qualified name.
- Diagnostics that outlive the toast: run warnings, truncation, skipped entries
  and files whose extractor threw are stored with the project and listed in the
  board's Health card.
- `tests/battle.mjs` (hostile trees), `tests/index-flow.mjs` (the index path),
  `tests/board.mjs` (sphere maths, palette contrast, stylesheet promises),
  `scripts/battle-scale.mjs` (100,000 files and 20,000 nodes, measured).
- `docs/RELEASE-1.5.md`, `docs/BATTLE-1.5.md`, `docs/DESIGN.md`,
  `docs/DELIVERY-GATE-1.5.md`.

### Changed

- The tab UI is gone (git history keeps it): the panel is one board plus one
  drawer. The command palette, 1–9 tab shortcuts, resizable inspector rails and
  the 2.5D graph camera were removed with it, and the panel now ships its own
  dark instrument palette instead of the host theme tokens.
- 18 suites, including the rewritten `tests/gui.mjs` and the new
  `tests/board.mjs`, run under `npm test`.

### Fixed

- Folder names that start with a dot or underscore, contain spaces or non-ASCII
  characters, or are long enough to overflow a project id are indexable:
  `slugOf()` trims to alphanumeric ends and caps the slug at 55 characters.
- The "Index repository" button did nothing on submit; it submits.
- `normalizeProjectEntry()` dropped `skipped` and `extractorErrors` on every
  save, so the coverage view always read empty.
- A poll for a project the user had switched away from could overwrite the
  visible detail.
- The walker counted symlinks with a reason string that no longer matched, so
  the preview never warned about them.
- The Trace panel in the drawer pre-filled `undefined` instead of the selected
  node's qualified name.

## [1.5.1] - 2026-12-02

Five extractors no longer degrade quadratically on pathological but ordinary
input. A generated Python file, a minified Markdown one-liner, a 50k-instruction
Dockerfile, an unterminated JavaScript class and a large Terraform module each
took 19-65 seconds to extract; all five now finish in under 150 ms, and the
whole reference repository indexes in 7.7 s.

### Fixed

- Python and Ruby block ends called `body.split('\n')` once per symbol, so a
  generated file cost O(symbols x bytes). The caller's single split is now
  passed in: a 1.1 MB Python file went from 28.7 s to 65 ms.
- JavaScript `braceEndLine()` scanned to end-of-file for every class, and an
  unterminated brace never exited early. A single `braceMatcher()` pass now
  records every brace pair up front: a 450 KB file went from 4.9 s to 48 ms.
- Markdown link extraction ran `matchAll()` on every `[`, rescanning to
  end-of-line each time. The loop is now guarded by `line.includes('](')`,
  which a match requires: a 200 KB minified line went from 3.0 s to 0.4 ms.
- Dockerfile line numbers counted newlines from offset 0 per instruction, and
  `infraEnsure()` scanned every existing symbol per insert. Both are indexed
  now: a 350 KB Dockerfile went from 3.0 s to 24 ms.
- Terraform block matching scanned to end-of-file per block and sliced the
  remainder each time. Line lookup is a binary search over precomputed offsets:
  a 1.45 MB module went from 22.9 s to 28 ms.
- The comment maskers built their output with `output += char` per character,
  which was the remaining superlinear term above 1 MB. They now copy runs with
  `slice` and join once.

### Added

- `scripts/bench-extract.mjs` measures each worst-case shape at n, 2n and 4n in
  a fresh process per size, because measuring all three in one process reports
  the previous run's heap rather than the algorithm.
- `tests/perf.mjs` gains a worst-case timing check per extractor: each shape
  must extract in under 1 s and must not grow more than 3x when the input
  doubles.

### Changed

- `tests/sphere-motion.mjs` samples 4 s of the pulse instead of 2.5 s. The beat
  is 0.58 Hz (1.72 s per cycle), so 2.5 s covered 1.48 cycles and could contain
  only one trough; the "turns over" check could never pass and had been failing
  on every run.

## [1.0.1] - 2026-11-07

Security release from an independent adversarial audit (11 probes, every finding reproduced).
No API, tool name, or store format changed; existing archives load unchanged.

### Security

- **Project ids are validated before they touch the filesystem.** `projectDir()` now requires
  `/^[a-z0-9][a-z0-9._-]{0,63}$/`, refuses `..` and reserved object keys (`__proto__`,
  `constructor`, `prototype`), and asserts the resolved directory is inside the store root.
  Previously `POST /projects/index` accepted a traversal id and `POST /projects/<id>/delete`
  recursively deleted whatever directory it pointed at.
- **Cross-site writes are refused.** Non-GET requests carrying `Sec-Fetch-Site: cross-site`,
  `Origin: null`, or a foreign `Origin` answer 403 `cross_site_refused`. Reads stay open,
  and clients that send no origin headers (curl, proxies) keep working.
- **The registry is a null-prototype map**, so `__proto__` and `constructor` can no longer
  masquerade as projects.
- **`detect_changes` validates its git revision.** An option-shaped `base`
  (`--output=<path>`) is refused instead of reaching `git diff`.
- **Reads resolve reparse points.** Containment is checked against `realpath`, so a junction
  named in a graph node cannot read outside the project root.
- **Cypher has a row budget.** A query that would materialise more than 200,000 rows before
  `LIMIT` fails with an actionable error instead of exhausting the heap.

### Fixed

- `index_repository` with `wait: true` returned in 8 ms with `run: undefined` while the
  project was still indexing, and its renderer then threw; it now waits for the run.
- `search_code` printed `undefined match(es) in undefined file(s)` and phantom context
  lines; it now reports real counts and numbered context.
- `get_file_outline` ignored its `label` and `limit` arguments; it now filters, clamps, and
  reports `total`/`truncated`.

### Added

- `tests/security.mjs` (41 checks): every finding above, red against 1.0.0, green here.
## [1.0.0], 2026-11-07

First release. Loom is a native DeepSeek Harness plugin (host half + React panel) that indexes a
repository into a persistent graph and exposes it to the agent through 17 tools and to humans
through a nine-tab panel.

### Added

- **Graph engine**: 28 node labels, 36 edge types, stable qualified-name identity, merging
  `addNode` (existing properties win), deduplicating `addEdge`.
- **Indexing pipeline**: repository walker with skip/allow rules (including `.github/workflows`,
  `.gitlab`, `.circleci`, `.devcontainer`), per-file extractors, resolver, atomic store.
- **12 language extractors**: JavaScript/TypeScript (incl. JSX/TSX), Python, Go, Rust, Java, Kotlin,
  C#, C/C++, PHP, Ruby, Swift, symbols with line spans, imports, call sites, and heritage/usage
  relations.
- **Markdown**: `Section` nodes with real `endLine` spans, relative links as `REFERENCES_FILE`,
  inline code spans as `MENTIONS`.
- **Infrastructure extractors**: Dockerfile, docker-compose, Kubernetes, Kustomize, Helm,
  Terraform/HCL, Makefile, GitHub Actions, GitLab CI, Ansible, backed by a dependency-free YAML
  subset parser with line numbers.
- **Manifest awareness**: `package.json`, `tsconfig.json` (incl. `paths` aliases), `pyproject.toml`,
  `go.mod`, `Cargo.toml`, `pom.xml`; declared dependencies become versioned `Package` nodes.
- **Query layer**: weighted `search_graph`, `get_file_outline`, `get_code_snippet`, `search_code`,
  read-only openCypher subset, `trace_path` (8 modes), `detect_changes`, `compare_graphs`,
  `get_architecture`, `check_index_coverage`, `ingest_traces`, `manage_adr`.
- **Panel**: overview, search, outline, trace, architecture, graph (SVG force layout), schema,
  ADR, and settings tabs; sidebar entry with disposal on unload.
- **Persistence**: revision-tracked registry, serialised write queue, atomic write + fsync,
  corrupt-file quarantine, LRU graph cache.
- **Tests**: 13 suites, 780 checks, including hostile inputs, a real-repo end-to-end index, a
  jsdom GUI suite that mounts the real client bundle, and a per-language performance budget.
- **Docs and screenshots**: `README.md` with nine real panel screenshots rendered from the shipped
  client bundle (`scripts/preview.mjs` + `scripts/shots.mjs`), `docs/internals.md` for the pipeline,
  identity rules, edge vocabulary and failure modes, and `scripts/verify-package.mjs` to prove the
  packed tarball mounts, indexes and unmounts cleanly.

### Fixed

- `/code` and `/snippet` (routes and tools) returned a `Promise` instead of its value because the
  async query functions were not awaited.
- `/outline` bypassed `outlineFile` and leaked the `File` node into the symbol list.
- Call sites that shared a line with a declaration were dropped from `CALLS`.
- **Catastrophic regex backtracking** in the generic C-family profiles: a 1 MB vendored
  `parser.c` took 28.7 s (97 % of it in one RegExp). Newline-crossing quantifiers were replaced by
  same-line classes plus a bounded wrapped-signature pass; full-repository indexing dropped from
  316.9 s to 8.95 s on the reference repository while extracting *more* functions than before.
- O(n²) symbol dedupe and per-symbol `split('\n')` in the generic engine.
- A `.github` walker hole that indexed issue templates; only `workflows` and `actions` are walked.
- Mojibake and a BOM in package metadata that broke validation on install.
- Panel layout: the shared form primitive was a column, so search/trace/cypher inputs stretched to
  220 px tall; the form is now a row with an explicit `.is-column` variant for the index/settings
  forms, and the duplicate `.dsh-loom-list-row` column rule that flattened every result row is gone.
- Overview showed a "recovered from a damaged store file" banner on a clean store, because an empty
  recovery string was treated as an incident.
- "Largest files" always printed "0 nodes"; the panel now reads the `count` field the host sends,
  and the GUI suite pins the rendering so the fixture cannot drift again.

### Known limitations

See [docs/internals.md](docs/internals.md#limits-and-failure-modes). The short version: regex
extraction is heuristic, names must match exactly one declaration to resolve, YAML support is a
deliberate subset, there is no incremental re-index, and 16 of the 36 edge types are reserved
vocabulary rather than emitted facts.
