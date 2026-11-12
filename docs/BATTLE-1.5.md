# Loom 1.5, battle record

> **Scope note.** This report was measured against the tab UI that existed before
> the 1.5 panel rebuild. Its host findings — indexing, hostile trees, the file
> cap, the 20,000-node project — still describe the shipped build. Rows that name
> panel files no longer exist: the panel is now a board (see `DESIGN.md` and
> `CONTRACTS.md` §9), and the browser suite is `tests/gui.mjs` + `tests/board.mjs`.

Measured on Windows 11, Node 22, one machine, no warm-up beyond the first
request. Every number below came from `scripts/battle-scale.mjs` and
`tests/battle.mjs` against the built plugin, through the real HTTP routes.

## The 100,000-file tree

A flat tree of 100 folders × 1,000 files, created in 103.5 s.

| Step | Result |
| --- | --- |
| `GET /projects/inspect` | 1,207 ms, counted 12,663 files, then stopped |
| preview truncation | `scan paused after 1.2 s`, "counted the first 12663 files and stopped early, so the real count is higher" |
| `POST /projects/index` | 4,382 ms, phase `done` |
| files indexed | 20,000 (the default cap), `truncated: true` |
| nodes / edges | 20,101 / 20,100 |
| warning | "stopped at the file cap after 20000 files (last file: pkg020/f0000.js); raise maxFiles to index the rest" |

The walk stops at the cap and says where it stopped. It does not throw, and it
does not pretend the tree was fully indexed.

## The 20,000-node project

2,000 files × 10 exported functions, with a cyclic import so the graph has
edges. Created in 4.8 s.

| Step | Result |
| --- | --- |
| `GET /projects/inspect` | 158 ms, 2,000 files |
| `POST /projects/index` | 1,415 ms, phase `done` |
| nodes / edges | 24,041 / 28,040 |
| `GET /graph?limit=700` | 6 ms, 700 nodes |
| `GET /graph?limit=20000` | 78 ms, 20,000 nodes (the slice cap) |
| `GET /search?q=fn1999_7` | 102 ms, 40 hits |
| `GET /outline?file=mod39/file49.js` | 1 ms, 11 symbols |
| `POST /cypher` | 38 ms, 5 rows |
| `graph.json` on disk | 9.73 MB |

## Hostile trees (`tests/battle.mjs`, 22 checks)

| Case | Result |
| --- | --- |
| junction pointing back into the tree | run finishes, reason `symlink loop: points back into src`, file count unaffected |
| 40-level nesting | `directory depth limit` reported, files above the limit still indexed |
| 3,000 files with `maxFiles: 500` | `truncated: true`, warning names 500 and the last file |
| folder denied with `icacls` | run finishes, readable files indexed, reason starts `unreadable` |
| files deleted ahead of the walker | `vanished during the walk` per entry, walk keeps going |
| unicode path with spaces | indexed, searchable |

## The cold check that tried to refute this file

A separate read-only pass, given only `docs/RELEASE-1.5.md` and the repository,
tried to refute every claim. It found one behaviour that did not match its
sentence (`Top` left the 3D painter running), one mechanism weaker than its name
(label de-duplication was a cell test, so a wide name could still overlap a
neighbour), one silent gap (extractor errors were stored and never rendered), and
five claims that were true only in the cases the author happened to try:

| Claim as first written | What the check found | Now |
| --- | --- | --- |
| any absolute folder path indexes | the store folder and an empty folder are absolute and refused | the claim names both refusals |
| loading states are skeletons, not spinners | panes are; the header and run bar are spinners on purpose | the claim says panes |
| the inspector rail is resizable | four of six rails had a handle | the graph inspector has one too; the Overview rail is a summary |
| the hero shows the project's graph, five largest files | it shows the loaded slice, and "largest" means most symbols | the claim says slice and symbols |
| 6,000 nodes stay interactive | one run of the 1,500 ms layout budget measured 2,093 ms | 22 iterations above 4,000 nodes, measured 0.63-0.69 s |
| labels never overlap | a cell is 76 px, a 28-character name is about 180 px | boxes collide, placed in priority order |
| `Top` returns to a view identical to the 2D tab | it was a top-down orbit frame | it switches back to the flat painter |

The verdict on the original document was "do not ship as written". Everything in
the table is fixed, or the sentence now says what is true. `npm test` after the
fixes: 18 suites, 1,261 checks.

## What this does not prove

- Frame rate on a 24,000-node graph in a real browser. `scripts/bench-graph.mjs`
  measures 6,000 nodes at 3.0 ms of draw commands (19.4 ms with raster) in
  headless Chromium; the 24,000-node case is measured for layout and projection
  only.
- Behaviour on a network drive, a case-insensitive filesystem, or a tree with
  more than 32 levels of legitimate nesting.
- Memory ceiling for a 400,000-node graph (the configured `maxNodes`).
