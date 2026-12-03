# Loom technical reference

This is the engineering document for the Loom plugin. It covers what the plugin registers, how the
index is built and stored, what the HTTP surface looks like, and where the current limits are. If you
want to know what Loom is for and how to install it, read the [README](../README.md) instead.

Loom is a DeepSeek Harness plugin, not a standalone service. It ships two halves that the harness
loads together:

| Half | Entry | Runs in |
| --- | --- | --- |
| Host | `lib/index.js` | the harness host process |
| Client | `lib/client.js` | the Web GUI, inside the panel slot |

Both are built from `src/host/*.js` and `src/client/*.js` by `node build.mjs`, which concatenates the
parts in filename order and syntax-checks the result. There is no bundler, no transpiler, and no
runtime dependency outside Node and React.

## What the plugin registers

The host half registers 18 tools and one HTTP route family under `/dsh-loom`. The client half
registers one main panel and one sidebar entry.

### Tools

Seventeen tools plus one upstream alias. Every tool returns rendered text with ids, counts and a
concrete next step, so a model can act on the answer without a second query.

| Tool | Purpose |
| --- | --- |
| `index_repository` | Index or re-index a repository. Async by default; `wait:true` blocks until the run settles. |
| `index_status` | Live run progress plus per-project stats. |
| `list_projects` | Indexed projects, paged. `detail:"stats"` adds label and edge breakdowns. |
| `delete_project` | Remove a project and its stored graph. |
| `search_graph` | Ranked structural search over name, qualified name, signature and docs. |
| `trace_path` | Path finding between two symbols. Modes: `calls`, `usage`, `data_flow`, `cross_service`, `topology`, `deploy`, `run`, `any`. |
| `trace_call_path` | Alias for `trace_path`, matching the upstream codebase-memory-mcp name. |
| `detect_changes` | Map a git diff to changed symbols, their callers, and a risk level. |
| `query_graph` | Read-only openCypher subset: `MATCH`, `WHERE`, `RETURN`, `ORDER BY`, `SKIP`, `LIMIT`, aggregates, variable-length paths. |
| `get_graph_schema` | Node labels, edge types, property keys, qualified-name format, supported Cypher. |
| `compare_graphs` | Diff two indexed states node by node. |
| `get_code_snippet` | Source window around a symbol, with context lines. |
| `get_file_outline` | Symbols of one file in source order. |
| `get_architecture` | Languages, packages, routes, hotspots, clusters, entry points. |
| `check_index_coverage` | Files without symbols, symbols without files, edges per file. |
| `search_code` | Literal or regex text search over indexed files. |
| `manage_adr` | Read or update the architecture decision record stored beside the index. |
| `ingest_traces` | Record observed caller to callee pairs from runtime traces. |

### HTTP routes

All routes answer raw JSON. A failure answers `{ error, code }` with a code the client can branch on
rather than a bare 500.

```
GET  /health | /status | /projects | /settings
GET  /fs/list?path=&q=&limit=
POST /projects/inspect | /projects/index | /projects/:id/cancel | /projects/:id/delete | /settings
GET  /projects/:id | /projects/:id/graph | /projects/:id/outline | /projects/:id/search
GET  /projects/:id/architecture | /projects/:id/coverage | /projects/:id/snippet
GET  /projects/:id/code | /projects/:id/trace | /projects/:id/adr
POST /projects/:id/cypher | /projects/:id/adr | /projects/:id/traces
```

`/fs/list` is what the folder picker reads. It carries the whole guard chain: relative paths, missing
paths, non-directories, NUL bytes, over-long paths, the store itself, and links whose target leaves
the folder or resolves back to it.

## Storage

Everything lives under `$DSH_HOME/dsh-loom/`, which defaults to `~/.dsh/dsh-loom`:

```
registry.json                projects, revision counter, recovery notes
settings.json                excludes, budgets, toggles
projects/<id>/graph.json     the graph: nodes, edges, stats
projects/<id>/adr.json       decision record and history
```

Writes are atomic: a temp file, an fsync, then a rename. A corrupt file is quarantined as
`<file>.corrupt-<timestamp>` and reported in `registry.recovery` instead of failing a request. A
registry row left in `status:"indexing"` by a process that stopped is reconciled to `status:"error"`
on the next load, and that correction is written back.

A store that cannot be created or written still answers. The routes serve an empty store with a
recovery note naming the cause, rather than failing every request with a raw errno string.

## Pipeline

```
repository -> walker -> extractors -> resolver -> graph -> tools (agent)
                                                          panel (human)
```

1. **Walk.** `src/host/40-walk.js` enumerates files under the root, applying four filters in order:
   the hardcoded skip lists, the hidden-file rules, `.gitignore` (root and nested, capped at 200
   files), and the configured excludes. An ignored directory is never descended into, so a negation
   pattern cannot resurrect a file inside it.
2. **Extract.** `src/host/44-extract-index.js` dispatches per file to one of 19 extractors. Files
   with no extractor are never read; they contribute a File node and nothing else. A file larger
   than `EXTRACT_MAX_BYTES` (8 MB) keeps its File node and is counted as oversized rather than read
   into memory.
3. **Resolve.** `src/host/46-resolve.js` turns imports, calls and relations into edges. A call that
   cannot be resolved to exactly one symbol is counted in `report.unresolvedCalls`, not guessed.
4. **Persist.** The graph is written as one JSON file per project.

Indexing runs asynchronously with progress, cancellation, and bounded budgets: file count, node cap,
per-file size, and exclude globs.

## Graph model

28 node labels and 36 edge types. Twelve of the edge names are reserved for analyzers that do not
exist yet; `docs/internals.md` lists exactly which edges are emitted today.

Node labels cover functions, classes, methods, files, folders, packages, sections, images, processes,
resources, routes and charts. Edge types cover the heritage, call, import and infrastructure
topology.

## Extractors

Twelve first-class programming languages: JavaScript and TypeScript including JSX and TSX, Python,
Go, Rust, Java, Kotlin, C#, C and C++, PHP, Ruby, Swift.

Infrastructure extractors: Dockerfile, docker-compose, Kubernetes, Helm, Kustomize, Terraform and
HCL, Makefile, GitHub Actions, GitLab CI, Ansible.

Documentation and manifests: Markdown sections and mentions, plus `package.json`, `tsconfig`,
`pyproject.toml`, `go.mod`, `Cargo.toml` and `pom.xml`.

The extractors are lexical, with comment and string masking, not tree-sitter. That is a deliberate
trade: no external binaries, no grammar downloads, no native build step.

## Performance

Measured on this machine with `node scripts/battle.mjs`, single pass, no cache:

| Repository | Files | Nodes | Edges | Time |
| --- | --- | --- | --- | --- |
| Loom itself | 104 | 1,485 | 2,983 | 0.97 s |
| dsh-scriptorium | 56 | 877 | 1,660 | 0.39 s |
| tree-sitter checkout (`_cbm-ref`, C and TS) | 3,433 | 35,804 | 113,013 | 12.7 s |

The three-repo battle run totals 3,582 files, 38,155 nodes and 117,645 edges in 13.8 s, at 260 files
per second, with 473 MB peak RSS and zero extractor errors. Determinism is checked by indexing twice
and comparing digests.

A larger tree was also measured end to end: `D:\Pi-Project` at 6,494 files produced 69,767 nodes and
198,444 edges in 20.0 s at the default heap, peaking at 992 MB. An earlier run of the same tree ran
out of memory after 246 s because whole files were read into memory; the 8 MB read limit is what
fixed it.

## Tests

`node tests/run.mjs` runs 30 suites and 1,793 checks. `node build.mjs && node tests/run.mjs` is what
`npm test` does.

The suites that matter most for changes to the host:

| Suite | Covers |
| --- | --- |
| `security.mjs` | Store guard, CSRF, path traversal, UNC aliases, argument injection |
| `hostile.mjs` | Malformed input on every route, self-junctions, oversized bodies |
| `robustness-1.6.mjs` | Failure codes, large repos, store corruption, palette floors |
| `walk.mjs` | `.gitignore` matching, nested files, negation, anchoring |
| `contracts.mjs` | Route and tool response shapes |
| `perf.mjs` | Growth ratios per language, so a quadratic extractor cannot land |

`node scripts/battle.mjs` indexes three real repositories and checks determinism and concurrency.

## Known limits

- No tree-sitter. Extractors are lexical and conservative. They do not follow macros, generics or
  dynamic dispatch. Unresolved calls are counted, not guessed. A signature wrapped over more than 12
  lines is not recognised as a function.
- Infrastructure identity is name-based. Two `Deployment/api` objects in different namespaces merge
  into one node.
- YAML is parsed by a small subset parser. Anchors, aliases and multi-line scalars are handled
  loosely.
- Re-indexing is a full rebuild. There is no incremental update.
- Single process, single user. The store is per `DSH_HOME`, not a shared service. Two harness
  instances on one store can lose a project, because each writes the whole registry from its own
  copy.
- Cypher support is a read-only subset. Anything else fails with `unsupported Cypher: ...`.
- `.gitignore` support covers the common subset: blanks, comments, bare names, trailing slashes,
  leading slashes, `*`, `?`, `**`, character classes and negation. It does not cover
  `[[:alpha:]]`, `.git/info/exclude`, the global `core.excludesFile`, case-insensitive matching, or
  full escape handling.

## Relationship to codebase-memory-mcp

Loom is a native re-implementation of the idea behind
[`DeusData/codebase-memory-mcp`](https://github.com/DeusData/codebase-memory-mcp): one persistent
graph of a repository that an agent can query instead of grepping. The tool vocabulary deliberately
follows the upstream server where the two overlap, so a prompt written against the MCP server reads
the same way here.

What differs is everything underneath, and it is not a drop-in replacement:

| | codebase-memory-mcp | Loom |
| --- | --- | --- |
| Transport | MCP server over stdio | native plugin routes and tools, no `mcpServers` entry |
| Runtime | its own binary or process | inside the harness host process |
| Parsing | tree-sitter grammars | lexical extractors with comment and string masking |
| Storage | SQLite | one JSON graph per project under `$DSH_HOME/dsh-loom` |
| UI | none | a board and a drawer in the harness Web GUI |
| Languages | tree-sitter's set | 12 first-class ids, `unknown` files still walked |

If you need tree-sitter fidelity, or a server other MCP clients can call, use the upstream project.
Loom trades some precision for zero external dependencies and a panel that only exists here.

## Building and developing

```bash
node build.mjs              # concatenate src/host/*.js and src/client/*.js into lib/
node tests/run.mjs          # every suite
node scripts/preview.mjs .  # capture real route payloads into docs/preview/
node scripts/shots.mjs      # render the board scenes into docs/media/ (needs a Chromium)
```

`src/host` parts concatenate in filename order into one module. Only the first and last part carry
`import` and `export`. `docs/CONTRACTS.md` is the seam document: labels, extractor contract, tool
contract, route conventions, theme tokens and test conventions. Read it before adding a part.
`docs/internals.md` explains the pipeline, the identity rules and every known limit in more depth.
