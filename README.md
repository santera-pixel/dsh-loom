# Loom — codebase memory for DeepSeek Harness

Loom is a native harness plugin (host half + React panel) that builds a persistent, queryable
code-intelligence graph from a repository and hands it to the agent as **17 tools**, with a
Lens-style panel for humans. No external binaries, no sidecar, no MCP bridge: it runs inside the
harness process, stores its index under `$DSH_HOME/dsh-loom`, and adds one sidebar entry.

![Loom overview](docs/media/overview.png)

```
  repository ──▶ walker ──▶ extractors ──▶ resolver ──▶ graph ──▶ tools (agent)
                (12 languages + infra + docs)                      panel (human)
```

## What it does

- **Indexes a repository on demand** — 12 language extractors (JavaScript/TypeScript incl. JSX/TSX,
  Python, Go, Rust, Java, Kotlin, C#, C/C++, PHP, Ruby, Swift) plus infrastructure and documentation
  extractors: Dockerfile, docker-compose, Kubernetes/Helm/Kustomize, Terraform/HCL, Makefile,
  GitHub Actions, GitLab CI, Ansible, and manifests (`package.json`, `tsconfig`, `pyproject.toml`,
  `go.mod`, `Cargo.toml`, `pom.xml`).
- **Builds one graph** with 28 node labels and 36 edge types (functions, classes, methods, files,
  folders, packages, sections, images, processes, resources, routes, charts, and the
  heritage/call/import/infra topology). Twelve of the 36 edge names are reserved for future
  analyzers; `docs/internals.md` lists exactly which edges are emitted today.
- **Answers questions over it**: ranked search, call paths, change impact from a git diff,
  architecture summary, coverage diagnostics, Cypher queries, source snippets, outlines, text
  search, and manifest-aware dependency versions.
- **Persists safely**: atomic writes with fsync, corrupt-file quarantine, revision-tracked registry,
  LRU graph cache; concurrent writers are serialised.
- **Runs indexing asynchronously** with progress, cancellation, and bounded budgets (file count,
  node cap, per-file size, exclude globs).

## Screenshots

All nine tabs, rendered from the real client bundle against a real index of this repository
(`scripts/preview.mjs` + `scripts/shots.mjs`).

| | |
| --- | --- |
| **Search** — ranked hits, score, source window | **Outline** — symbols of one file in order |
| ![Search](docs/media/search.png) | ![Outline](docs/media/outline.png) |
| **Trace** — every hop with its edge type | **Architecture** — languages, packages, hotspots |
| ![Trace](docs/media/trace.png) | ![Architecture](docs/media/architecture.png) |
| **Graph** — force layout, click to inspect | **Schema** — labels, edges, Cypher console |
| ![Graph](docs/media/graph.png) | ![Schema](docs/media/schema.png) |
| **ADR** — six-section decision record | **Settings** — excludes, budgets, toggles |
| ![ADR](docs/media/adr.png) | ![Settings](docs/media/settings.png) |

## Install

```bash
dsh plugin add D:\path\to\dsh-loom        # local checkout
dsh plugin add dsh-loom                    # once published
```

Or from the agent: `plugin_manager { action: "install_bundle", target: "D:\\path\\to\\dsh-loom" }`.
Enable it in **Settings → Plugins**, then open **Loom** in the sidebar.

## The 17 tools

| Tool | Purpose |
| --- | --- |
| `index_repository` | Index (or re-index) a repository; async by default, `wait:true` to block |
| `index_status` | Live run progress plus per-project stats |
| `list_projects` | Indexed projects, paged; `detail:"stats"` for label/edge breakdowns |
| `delete_project` | Remove a project and its stored graph |
| `search_graph` | Ranked structural search over the graph (name, qualified name, signature, docs) |
| `trace_path` | Path finding between two symbols; modes `calls`, `usage`, `data_flow`, `cross_service`, `topology`, `deploy`, `run`, `any` |
| `detect_changes` | Map a git diff to changed symbols, callers, and a risk level |
| `query_graph` | Read-only openCypher subset (`MATCH … WHERE … RETURN … ORDER BY/SKIP/LIMIT`, aggregates, var-length paths) |
| `get_graph_schema` | Node labels, edge types, property keys, qualified-name format, Cypher subset |
| `compare_graphs` | Diff two indexed states node by node |
| `get_code_snippet` | Source window around a symbol, with context lines |
| `get_file_outline` | Symbols of one file in source order |
| `get_architecture` | Languages, packages, routes, hotspots, clusters, entry points |
| `check_index_coverage` | Files without symbols, symbols without files, edges per file |
| `search_code` | Literal or regex text search over indexed files |
| `manage_adr` | Read/update the architecture decision record stored beside the index |
| `ingest_traces` | Record observed caller→callee pairs from runtime traces |

Every tool renders its own text — ids, counts, and a concrete next step — so the model does not
have to re-query to use the answer.

## The panel

Nine tabs, all live over the HTTP routes below:

- **Overview** — projects, index form with progress/cancel, languages, largest files.
- **Search** — ranked hits with score rationale; selecting a hit shows its source window.
- **Outline** — symbols of a file in source order.
- **Trace** — from/to, mode, direction, depth; renders each hop with its edge type.
- **Architecture** — language mix, packages, hotspots, strongly-connected clusters, entry points, routes.
- **Graph** — a deterministic force layout of up to a few hundred nodes, click to inspect.
- **Schema** — label/edge counts and a read-only Cypher console with a result table.
- **ADR** — the six-section decision record with save history.
- **Settings** — excludes, budgets, hidden/test toggles, auto-index.

## HTTP surface

All routes live under `/dsh-loom` and answer raw JSON (`{ error, code }` on failure):

```
GET  /health | /status | /projects | /settings
POST /projects/index | /projects/:id/cancel | /projects/:id/delete | /settings
GET  /projects/:id | /projects/:id/graph | /projects/:id/outline | /projects/:id/search
GET  /projects/:id/architecture | /projects/:id/coverage | /projects/:id/snippet
GET  /projects/:id/code | /projects/:id/trace | /projects/:id/adr
POST /projects/:id/cypher | /projects/:id/adr | /projects/:id/traces
```

## Storage

`$DSH_HOME/dsh-loom/` (default `~/.dsh/dsh-loom`):

```
registry.json                projects, revision counter, recovery notes
settings.json                excludes, budgets, toggles
projects/<id>/graph.json     the graph (nodes + edges + stats)
projects/<id>/adr.json       decision record and history
```

Writes are atomic (`tmp` + fsync + rename); corrupt files are quarantined as
`<file>.corrupt-<timestamp>` and reported in `registry.recovery` instead of crashing a request.

## Performance

Measured on this machine (`node scripts/preview.mjs` / `tmp` probes), single pass, no cache:

| Repository | Files | Nodes | Edges | Time |
| --- | --- | --- | --- | --- |
| Loom itself | 112 | 966 | 1,735 | 0.6 s |
| tree-sitter checkout (`_cbm-ref`, C + TS) | 3,469 | 38,716 | 121,925 | 8.9 s |

The earlier 316 s on the same checkout was a regex backtracking bug in the C/C++ function rule;
`docs/internals.md` records the failure mode so it does not come back.

## Develop

```bash
node build.mjs              # concatenate src/host/*.js and src/client/*.js into lib/
node tests/run.mjs          # every suite (13 suites, 780 checks)
node scripts/preview.mjs .  # capture real route payloads into docs/preview/
node scripts/shots.mjs      # render the nine tabs into docs/media/ (needs a Chromium)
```

`src/host` parts concatenate in filename order into one module; only the first and last part
carry `import`/`export`. `docs/CONTRACTS.md` is the seam document (labels, extractor contract,
tool contract, route conventions, theme tokens, test conventions) — read it before adding a part.
`docs/internals.md` explains the pipeline, the identity rules, and every known limit.

## Relationship to codebase-memory-mcp

Loom is a native re-implementation of the idea behind
[`DeusData/codebase-memory-mcp`](https://github.com/DeusData/codebase-memory-mcp): one persistent
graph of a repository that an agent can query instead of grepping. The tool vocabulary deliberately
follows the upstream MCP server where the two overlap (`list_projects`, `search_graph`, `search_code`,
`get_code_snippet`, `get_file_outline`, `trace_path`, `detect_changes`, `get_architecture`,
`check_index_coverage`, `compare_graphs`, `ingest_traces`, `query_graph`, `manage_adr`, …), so a
prompt written against the MCP server reads the same way here.

What is different is everything underneath, and it is not a drop-in replacement:

| | codebase-memory-mcp | Loom |
| --- | --- | --- |
| Transport | MCP server over stdio | native plugin routes + tools, no `mcpServers` entry |
| Runtime | its own binary/process | runs inside the Harness host process |
| Parsing | tree-sitter grammars | lexical extractors with comment/string masking |
| Storage | SQLite | one JSON graph per project under `$DSH_HOME/dsh-loom` |
| UI | none | nine-tab panel in the Harness Web GUI |
| Languages | tree-sitter's set | 12 first-class ids, `unknown` files still walked |

If you need tree-sitter's fidelity or a server that other MCP clients can call, use the upstream
project. Loom trades some precision for zero external dependencies and a panel that only exists here.
That trade is spelled out in [docs/internals.md](docs/internals.md#limits-and-failure-modes).

## Known limits

- No tree-sitter: extractors are lexical (comment/string masked) and intentionally conservative.
  They do not follow macros, generics, or dynamic dispatch; unresolved calls are counted, not
  guessed. A signature wrapped over more than 12 lines is not recognised as a function.
- Infra identity is name-based: two `Deployment/api` objects in different namespaces merge into one
  node.
- YAML is parsed by a small subset parser, not a full one: anchors, aliases and multi-line scalars
  are handled loosely.
- Re-indexing is a full rebuild — there is no incremental update.
- Single-process, single-user: the store is per `DSH_HOME`, not a shared service.
- Cypher support is a read-only subset; anything else fails with `unsupported Cypher: …`.

## License

MIT © 2026 santera-pixel
