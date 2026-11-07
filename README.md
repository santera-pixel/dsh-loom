# Loom — codebase memory for DeepSeek Harness

Loom is a native harness plugin (host half + React panel) that builds a persistent, queryable
code-intelligence graph from a repository and gives it to the agent as **17 tools**, plus a
Lens-style panel for humans. No external binaries, no sidecar, no MCP bridge — it runs inside
the harness process, stores its index under `$DSH_HOME/dsh-loom`, and adds one sidebar entry.

```
  repositories ──▶ walker ──▶ extractors ──▶ resolver ──▶ graph ──▶ tools (agent)
   (12 languages)              (symbols, imports, calls, relations)   panel (human)
```

## What it does

- **Indexes a repository on demand** — 12 language extractors (JavaScript/TypeScript incl.
  JSX/TSX, Python, Go, Rust, Java, Kotlin, C#, C/C++, PHP, Ruby, Swift) plus Markdown docs.
  Symbol extraction, imports, call sites, and heritage/usage relations.
- **Builds one graph** with 28 node labels and 36 edge types (classes, methods, functions,
  routes, packages, files, folders, modules, and the heritage/call/import topology).
- **Answers questions over it**: ranked search, call paths, change impact from a git diff,
  architecture/summary, coverage diagnostics, Cypher queries, source snippets, outlines,
  text search.
- **Persists safely**: atomic writes with fsync, corrupt-file quarantine, revision-tracked
  registry, LRU graph cache; concurrent writers are serialised.
- **Runs indexing asynchronously** with progress, cancellation, and bounded budgets
  (file count, node cap, per-file size, exclude globs).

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
- **Architecture** — language mix, packages, hotspots, strongly-connected clusters, entry
  points, routes.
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
registry.json               projects, settings, recovery notes
projects/<id>/graph.json    the graph (nodes + edges + stats)
projects/<id>/adr.json      decision record and history
```

Writes are atomic (`tmp` + fsync + rename); corrupt files are quarantined as
`<file>.corrupt-<timestamp>` and reported in `registry.recovery` instead of crashing a request.

## Develop

```bash
node build.mjs            # concatenate src/host/*.js and src/client/*.js into lib/
node tests/run.mjs        # every suite (9 suites, 500+ checks)
```

`src/host` parts concatenate in filename order into one module; only the first and last part
carry `import`/`export`. `docs/CONTRACTS.md` is the seam document (labels, extractor contract,
tool contract, route conventions, theme tokens, test conventions) — read it before adding a
part.

## Known limits

- No tree-sitter: extractors are lexical (comment/string masked) and intentionally conservative.
  They do not follow macros, generics, or dynamic dispatch; unresolved calls are counted, not
  guessed.
- Infra-as-code indexing (Docker/K8s/Terraform) is not implemented yet; those files are walked
  and counted, but not turned into Resources/Charts.
- Single-process, single-user: the store is per `DSH_HOME`, not a shared service.
- Cypher support is a read-only subset; anything else fails with `unsupported Cypher: …`.

## License

MIT © 2026 santera-pixel
