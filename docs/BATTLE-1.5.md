# Loom 1.5, battle record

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

## What this does not prove

- Frame rate on a 24,000-node graph in a real browser. `scripts/bench-graph.mjs`
  measures 6,000 nodes at 3.0 ms of draw commands (19.4 ms with raster) in
  headless Chromium; the 24,000-node case is measured for layout and projection
  only.
- Behaviour on a network drive, a case-insensitive filesystem, or a tree with
  more than 32 levels of legitimate nesting.
- Memory ceiling for a 400,000-node graph (the configured `maxNodes`).
