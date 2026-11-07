# Loom internals

What the index actually contains, how it is built, and where the sharp edges are.
This is the document to read before trusting a query result.

- [Pipeline](#pipeline)
- [Graph model](#graph-model)
- [Extractors](#extractors)
- [Resolver: who owns identity](#resolver-who-owns-identity)
- [Query layer](#query-layer)
- [Persistence](#persistence)
- [Limits and failure modes](#limits-and-failure-modes)
- [Performance](#performance)

## Pipeline

```
walkRepository ─▶ extractSource (per file) ─▶ buildGraph (resolver) ─▶ store.writeGraph
   skip rules        symbols/imports/calls        nodes + edges         atomic JSON
                     relations/manifests
```

1. **Walk** (`src/host/40-walk.js`) lists files under the project root, applies skip
   directories (`node_modules`, `dist`, `build`, `.git`, `target`, `vendor`, …), version-control
   and lock files, the project's exclude globs, the `includeHidden` and `indexTests` settings, and
   the `maxFiles` / `maxFileSizeKb` budgets. Hidden infrastructure is allowed through on purpose:
   `.github/workflows`, `.github/actions`, `.gitlab`, `.circleci`, `.devcontainer`,
   `.gitlab-ci.yml`, `.travis.yml`, `.drone.yml`, `.pre-commit-config.yaml`, `.env.example`.
2. **Extract** (`src/host/42`–`49`): a filename table wins over the language table, so
   `Dockerfile`, `docker-compose.yml`, `Makefile`, `go.mod`, `Cargo.toml`, `pom.xml`, `tsconfig.json`
   and `.github/workflows/*.yml` are routed to their own extractor. Every extractor returns
   `{ symbols, imports, calls, relations, manifest?, manifestPackages? }`; a thrown error is
   recorded as `error` on that file and never aborts the run.
3. **Resolve** (`src/host/46-resolve.js`) is the only place that creates identity: it turns the
   per-file drafts into graph nodes and edges (see below).
4. **Store** (`src/host/30-store.js`) writes the serialised graph atomically.

Indexing runs as an asynchronous job with progress, cancellation, and hard caps
(`maxFiles`, `maxNodes`, `maxFileSizeKb`). There is **no incremental re-index**: a run rebuilds the
whole project graph. For repositories up to a few thousand files that is a few seconds; see
[Performance](#performance).

## Graph model

### Node labels (28)

| Group | Labels |
| --- | --- |
| Containers | `Project`, `Package`, `Folder`, `File`, `Module`, `Section` |
| Types | `Class`, `Struct`, `Interface`, `Trait`, `Enum`, `Type` |
| Members | `Function`, `Method`, `Field`, `Variable`, `Constant`, `Macro`, `Decorator` |
| Interfaces | `Route`, `Channel`, `Table` |
| Infrastructure | `Process`, `EnvVar`, `Resource`, `Chart`, `Image` |
| Version control | `Branch` |

### Edge types (36)

Produced by the extractors and the resolver today:

| Edge | Meaning |
| --- | --- |
| `CONTAINS_FOLDER`, `CONTAINS_FILE` | repository tree |
| `DEFINES`, `DEFINES_METHOD` | file/class declares a symbol |
| `IMPORTS` | file imports a file or a (possibly declared) package |
| `CALLS`, `CALL_REFERENCE` | call site resolved to a declaration / to a container |
| `USAGE`, `DECORATES` | heritage or annotation-like reference found by a language profile |
| `INHERITS`, `IMPLEMENTS` | class heritage |
| `REFERENCES_FILE` | link-style reference (Markdown link, imported asset) |
| `MENTIONS` | a code span in a document names a symbol |
| `HANDLES`, `SPAWNS`, `CONFIGURES`, `INFRA_MAPS`, `CONNECTS_TO`, `DEPLOYS`, `DEPENDS_ON` | infrastructure wiring |

Reserved vocabulary — declared in the schema, valid in `query_graph` and in trace modes, but **not
emitted by any extractor yet**: `OVERRIDE`, `RAISES`, `THROWS`, `WRITES`, `DATA_FLOWS`,
`HTTP_CALLS`, `GRPC_CALLS`, `ASYNC_CALLS`, `EMITS`, `LISTENS_ON`, `TESTS`, `TESTS_FILE`,
`SIMILAR_TO`, `SEMANTICALLY_RELATED`, `FILE_CHANGES_WITH`, `HAS_BRANCH`. The vocabulary is kept for
parity with the upstream MCP; `ingest_traces` records observed caller → callee pairs as `CALLS`.

### Identity

Every node has a stable id derived from its qualified name:
`<projectId>.<path without extension, dots escaped>.<scope>.<name>`.

- `addNode` merges by qualified name. **Existing props win** (`{ ...incoming, ...existing }`), so a
  node created early by a cheap pass (a declared package with a version) keeps its facts when a
  later pass mentions it again.
- `addEdge` dedupes by edge id, so the same `(type, from, to)` pair never appears twice even when
  it occurs on several lines; self-edges are dropped except `SIMILAR_TO`.

## Extractors

### Programming languages

| Language | Symbols | Imports | Calls | Relations |
| --- | --- | --- | --- | --- |
| JavaScript, TypeScript (JSX/TSX) | functions, classes, methods, arrow/const functions, fields | ESM + CJS + re-exports, dynamic `import()` | identifier calls, member calls, `new` | `INHERITS`, `IMPLEMENTS`, `USAGE` (JSX components) |
| Python | functions, classes, methods, module-level constants | `import`, `from … import` | calls | inheritance |
| Go | functions, methods (receiver), structs, interfaces | single + grouped imports | calls | — |
| Rust | functions, structs, enums, traits, mods, impl methods | `use` | calls | `IMPLEMENTS` (`impl X for Y`), trait bounds |
| Java, Kotlin, C# | classes, records, interfaces, enums, methods | package/using/import | calls | `INHERITS`, `IMPLEMENTS` |
| C, C++ | functions, structs, classes, enums, typedefs | `#include` (quoted → file) | calls | — |
| PHP | classes, interfaces, traits, functions, methods | `use`, `require` | calls | `INHERITS`, `IMPLEMENTS` |
| Ruby | classes, modules, methods | `require` | calls | — |
| Swift | classes, structs, protocols, enums, functions | `import` | calls | `INHERITS` |

The generic engine (`src/host/49-extract-generic.js`) drives the C-family, JVM, PHP, Ruby and Swift
profiles from a declarative table (block style `brace`/`indent`/`keyword`, type rules, function
rules, import rules, relation rules) and is where most of the regex risk lives — see
[Performance](#performance).

### Documents

`extractMarkdown` (`src/host/43-extract-doc.js`) emits one `Section` per heading with a real
`endLine` span (next heading of the same or higher level, else end of file), relative links as
`REFERENCES_FILE` candidates, and inline code spans as `MENTIONS` (identifier-shaped only, stoplist
applied, ≤ 200 per file, deduped).

### Infrastructure

`extractSource` routes by filename into `src/host/47-extract-infra.js`, which contains a small
dependency-free YAML subset parser (mappings, sequences, flow collections, block scalars, quotes,
comments, Helm `{{ … }}` stripped, line numbers preserved) and extractors for:

| File | Nodes | Edges |
| --- | --- | --- |
| `Dockerfile*` | `Image` per `FROM`, `Process` per stage/`RUN`, `EnvVar`, `Resource port/<n>` | `DEPLOYS`, `CONFIGURES`, `CONNECTS_TO`, `SPAWNS`, `DEPENDS_ON` |
| compose | `Process service/<name>`, `Image`, `EnvVar`, `Resource port/<n>`, `Resource volume/<src>` | `DEPENDS_ON`, `INFRA_MAPS`, `CONFIGURES` |
| Kubernetes (any `*.yml` with `apiVersion`+`kind`) | workload → `Process <Kind>/<name>`, Service/Ingress → `Route`, ConfigMap/Secret/other → `Resource`, `Image` per container | `HANDLES` (selector match, ingress → service), `CONFIGURES`, `DEPLOYS` |
| Kustomize | `Resource kustomization/<file>`, `Resource resource/<path>` | `INFRA_MAPS` |
| Helm | `Chart chart/<name>` | — |
| Terraform / HCL | `Resource <type>.<name>`, `Resource data.<type>.<name>`, `Resource module.<name>` with `props {provider, type, shortName}` | `DEPENDS_ON` (explicit + identifier references) |
| Makefile | `Process make/<target>` with the recipe in props | `DEPENDS_ON` (prerequisites, `$(MAKE) x`) |
| GitHub Actions, GitLab CI | `Process job/<id>`, `Resource action/<uses>` | `DEPENDS_ON` (`needs`, `dependencies`), `CONFIGURES` |
| Ansible | `Process play/<hosts>`, `Process task/<name>`, role `Resource` | `SPAWNS`, `CONFIGURES` |

### Manifests

`package.json`, `tsconfig.json`, `pyproject.toml`, `go.mod`, `Cargo.toml`, `pom.xml` feed the
resolver: declared dependencies become `Package` nodes with `props { external: true, declared: true,
version }`, so a later bare `import` merges into the declared node instead of dropping the version.
`tsconfig.json` `baseUrl` + `paths` aliases (`@app/*` → `src/*`) resolve to local files with
`props.resolved === 'alias'` rather than being misclassified as external packages.

## Resolver: who owns identity

For each file, in this order:

1. **Folders** — `CONTAINS_FOLDER` edges from the directory tree.
2. **Files** — a `File` node per indexed path; `Module` nodes where an extractor provides one.
3. **Symbols** — `DEFINES` from the file, `DEFINES_METHOD` from the enclosing class/interface/enum.
4. **Manifest packages** — declared `Package` nodes and their `IMPORTS` edges.
5. **Imports** — relative specifiers resolve through a candidate list (bare path, then the
   resolvable extensions, then index files, case-insensitive fallback). Bare specifiers try the
   `paths` aliases first, then a `Package` node with `props { external, builtin }`.
6. **Calls** — attributed to the deepest enclosing symbol at that line (`enclosingSymbol`), else to
   the `File` node.
7. **Relations** — an explicit `relation.from` owner wins, else the enclosing symbol, else the file.
   The target resolves local-first (same file), then `resolveSymbolByName`, which requires **exactly
   one** declaration match and ignores containers (`Project`, `Folder`, `File`, `Package`). Anything
   else is recorded in `report.unresolvedRelations` and dropped (capped at 500 per file).

That unique-match rule is the honest core of the design: without a type checker, a name that
matches two declarations is ambiguous, and Loom refuses to guess.

## Query layer

- **Search** (`src/host/60-query.js`) ranks candidates by weighted field matches (exact name >
  qualified-name suffix > name substring > signature > doc text) and returns the score breakdown
  so an agent can explain why a node matched.
- **Cypher subset** (`src/host/65-cypher.js`): `MATCH` with node patterns and relationship chains,
  `WHERE` (comparison, `CONTAINS`, `STARTS WITH`, `ENDS WITH`, `IN`, `IS NULL`, boolean
  combinations), `RETURN` with properties, `count(*)`, `collect`, `ORDER BY`, `SKIP`, `LIMIT`,
  variable-length paths with bounds. It is read-only by construction: no `CREATE`, `MERGE`,
  `DELETE`, `SET`.
- **Trace** (`src/host/70-trace.js`): breadth-first path search over an edge family
  (`calls`, `usage`, `data_flow`, `cross_service`, `topology`, `deploy`, `run`, `any`), `direction`
  out/in/both, bounded depth, self-paths allowed. `detect_changes` parses a unified diff
  (including renames and insertion-point hunks), maps it onto symbols, and walks callers to a risk
  level. `compare_graphs` diffs two stored graphs node by node.
- **Architecture** (`src/host/75-arch.js`): language mix, packages, routes, hotspots (callers),
  dependency clusters, entry points, coverage diagnostics (files without symbols, symbols without
  files, edges per file).

## Persistence

Under `$DSH_HOME/dsh-loom`:

```
registry.json            projects (object keyed by id), revision counter, recovery notes
settings.json            settings written from the Settings tab
projects/<id>/graph.json the graph: nodes, edges, stats, run metadata (traces land here too)
projects/<id>/adr.json   architecture decision record + history
projects/<id>/*.corrupt-<ts>  quarantined payloads that failed to parse
```

Writes go through a serialised queue; the file is written to a temporary name, fsynced, and
renamed, so a crash leaves either the old or the new graph — never a half-written one. A file that
fails to parse is quarantined (renamed aside) instead of being deleted. Graphs are cached in memory
with an LRU bound so repeated queries do not re-read JSON.

## Limits and failure modes

Honest list, roughly in order of how often they bite:

- **Regex, not a parser.** Generic extractors do not build an AST. Macro-heavy C (preprocessor
  tricks, K&R declarations), C++ templates, Kotlin receivers, and heavily generated sources will
  lose symbols or produce none. Where a profile cannot be sure, it prefers to miss a symbol over
  inventing one.
- **Wrapped signatures** are recovered by joining up to 12 continuation lines; a parameter list
  that spans more than that is not recognised.
- **No type resolution.** A call to `save()` matches only if exactly one declaration named `save`
  exists; otherwise the call is recorded unresolved. Interfaces and duck typing therefore produce
  unresolved relations rather than wrong edges.
- **YAML is a subset.** Anchors/aliases and merge keys are not expanded; exotic flow collections and
  multi-document edge cases may be skipped. Helm template expressions are stripped before parsing,
  so values that depend on `.Values` are not evaluated.
- **Infrastructure identity is name-based.** A Kubernetes Service that selects pods by a label the
  indexer did not see will not produce `HANDLES`. Compose/k8s cross-file references are matched by
  name, not by cluster state.
- **No incremental indexing.** Every run rebuilds the project. There is no file watcher and no
  partial invalidation.
- **Single writer.** One index job per project at a time; a second `index_repository` call joins the
  running job instead of starting a parallel one.
- **Caps are silent by design.** `maxFiles` / `maxNodes` stop the walk and mark the run truncated;
  the payloads report `truncated: true` and the panel shows it. They are not errors.
- **Vocabulary vs reality.** 16 of the 36 declared edge types are reserved and never emitted (see
  [Graph model](#graph-model)). Queries against them return nothing rather than failing.
- **Not multi-user.** No authentication, no per-user views; the store is a directory in the user's
  harness home. Do not point two harness instances at the same `DSH_HOME`.

## Performance

Measured on this machine (Windows, Node 24), `_cbm-ref` = a 3,470-file C/C++/TypeScript repository
with vendored tree-sitter grammars:

| Phase | Time |
| --- | --- |
| walk | 0.1 s |
| read + extract | 6.3 s |
| resolve + build | 2.6 s |
| **total** | **8.95 s** |
| result | 38,716 nodes / 121,925 edges, 0 extractor errors |

That total was **316.9 s** before the fix described below, and 19.2 s after the first pass.

The interesting failure: one 1 MB vendored `parser.c` took 28.7 s, and a CPU profile put 97 % of the
time in a single RegExp — `^[ \t]*(?:template\s*<[^>]*>\s*)?[\w:<>,*& \t]+?\b(\w+)\s*\([^;{}]*\)…`,
whose lazy prefix combined with a newline-crossing class backtracks catastrophically. Two changes
fixed it:

1. **Ban newline-crossing quantifiers in profiles.** Same-line-only classes (`[^;{}\n]*`,
   `[ \t]*` instead of `\s*`) made every file cheap, at the cost of missing wrapped signatures.
2. **Recover wrapped signatures without the regex.** `continuesSignature(line)` detects a line that
   ends in `(` or `,` with open paren depth; the extractor joins a bounded 12-line window with
   spaces (so byte offsets stay 1:1), runs the same-line rule once on that window, and accepts the
   match only if it starts on the candidate line. That keeps coverage *above* the old
   newline-crossing version while staying linear: 25,112 functions on files ≤ 250 KB in 2.3 s
   (old code: 24,447 in 12.0 s).

Also fixed in the same pass: symbol dedupe was O(n²) (`symbols.some`) and computed each signature
with a fresh `body.split('\n')`; it is now a `Set` keyed by `kind/name/line` with one split reused.

`tests/perf.mjs` guards this with a 736 KB generated file per language and a 2.5 s per-file budget;
current worst case is under 200 ms, and the worst real file (1 MB `parser.c`) extracts in 31 ms.
