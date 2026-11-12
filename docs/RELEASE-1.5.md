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
- **Evidence.** `POST /dsh-loom/projects/inspect` (`describeRoot()` in
  `src/host/85-routes.js`, `inspectRoot()` in `src/host/40-walk.js`), the
  add-project panel in `src/client/50-rail.js`, `tests/index-flow.mjs` (inspect
  is side-effect free: two `/status` reads around it are identical).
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
  returns them; the board's Health card (`src/client/50-rail.js`) lists every
  warning with its count, and the Graph card says `truncated` when the slice was
  cut. `tests/battle.mjs` asserts the counts survive the save.

## 4. One board, one drawer

- **Claim.** The panel is a single board, not a page of tabs: a projects rail, the
  memory sphere, a totals/languages/health column, and a row of cards (graph,
  label mix, architecture, terminal, memory, edge types). The working tools live
  in a drawer opened from the top bar and closed with `Escape`.
- **Claim.** Every number on the board is derived from the payload — counts from
  the project row, label and edge mixes from `stats`, architecture chips from the
  architecture route, health from the warnings above. Nothing is hard-coded.
- **Claim.** The board is responsive without a second design: three columns above
  1280 px, two at 900–1280, one under 900, with the rail and side column stacking.
- **Evidence.** `src/client/60-app.js` (shell), `40-panels.js`, `50-rail.js`,
  `70-dossier.js`; `tests/gui.mjs` (43 checks) drives the board, the cards, the
  drawer's five panels and the terminal through the real bundle in jsdom;
  `docs/media/board.png`, `board-wide.png`, `board-narrow.png`.

## 5. The board leads with the graph

- **Claim.** The hero is the indexed slice as a real WebGL2 point cloud: a
  Fibonacci shell of up to 2,200 nodes coloured by kind, a sparse additive edge
  lattice, an additive core whose brightness pulses, and a slow drift that stops
  when you drag or when the OS asks for reduced motion.
- **Claim.** Drag orbits, the wheel zooms, and clicking a point selects the node:
  the shader and the CPU projection share `HERO_FIT`, so the hit test lands on
  the point under the cursor. Sticky tags name the busiest nodes.
- **Claim.** Without WebGL2 the same geometry is drawn on Canvas2D; without a 2D
  context the hero degrades to text and the rest of the board is unaffected.
- **Evidence.** `src/client/20-gl.js` + `30-hero.js`; `tests/board.mjs` (31
  checks) proves the shell is unit-length and deterministic, the rotation matrix
  is orthonormal, the projection matches the shader's fit constant, and the payload
  caps itself; `tests/gui.mjs` asserts the canvas reports `webgl2`, `canvas2d`
  or `text`; `docs/media/board.png`, `board-inspect.png`.

## 6. The drawer keeps the tools without a tab strip

- **Claim.** Trace, Outline, Schema, ADR and Settings stay reachable from the
  board in one drawer, over the same store, with the board still visible behind
  a scrim.
- **Claim.** Trace pre-fills the selected node's qualified name and reads the
  form at submit, so injected or pasted text works; a failing query shows its
  error in the drawer instead of blanking it.
- **Evidence.** `src/client/70-dossier.js`; `tests/gui.mjs` types a symbol,
  traces it and asserts a path renders, then opens each of the other panels;
  `docs/media/board-dossier.png`.

## 7. Motion explains state

- **Claim.** The sphere drifts and pulses because it is the subject of the panel;
  everything else moves only to explain a state change. No transition animates a
  layout property, and every duration stays under 900 ms.
- **Claim.** `prefers-reduced-motion: reduce` stops the drift and the pulse and
  collapses transitions to 1 ms; the sphere is still orbitable.
- **Evidence.** `tests/board.mjs` scans every `transition:` line for layout
  properties and every `ms` value, and asserts the reduced-motion rule exists;
  `src/client/20-gl.js` reads `matchMedia('(prefers-reduced-motion: reduce)')`.

## 8. The palette is deliberate and measured

- **Claim.** The board is a fixed dark instrument: three ink steps on near-black
  surfaces plus one accent per channel. It is dark-only by design, and a light
  host theme gets a dark panel — the cost is stated in `DESIGN.md`.
- **Claim.** Every ink and accent clears 4.5:1 on every surface: ink 16.5:1,
  secondary 7.5:1, metadata 4.7:1 at worst, accents 5.3–12.9:1.
- **Evidence.** `tests/board.mjs` parses the palette out of `src/client/05-tokens.js`,
  computes WCAG contrast against `--panel`, and fails below 4.5:1 or if the three
  ink steps stop being distinct.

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
