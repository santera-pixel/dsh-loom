# Loom

**Codebase memory for DeepSeek Harness** — a persistent, queryable graph of a
repository's files, symbols, imports and calls, built and served *inside* the
harness: native host routes, native tools, native panel. No MCP bridge, no
external binary, no daemon.

Loom is a from-scratch reimplementation of the idea behind
[codebase-memory-mcp](https://github.com/DeusData/codebase-memory-mcp) as a
first-class DSH plugin.

> **Status: pre-1.0 (0.1.0 scaffold).** The indexing pipeline, graph store and
> the first four tools are in place; the remaining tools and Lens tabs land in
> the cards tracked in this repository's task board. Everything below describes
> what exists *now*, not the target.

## What works today

- **Index a repository** into a graph: folders → files → symbols (classes,
  methods, functions, sections) with `CONTAINS_FOLDER`, `CONTAINS_FILE`,
  `DEFINES`, `DEFINES_METHOD`, `IMPORTS`, `CALLS`, `CALL_REFERENCE` edges.
- **Extractors**: JavaScript/TypeScript (incl. JSX/TSX), Markdown.
- **Store**: one JSON graph per project under `<DSH_HOME>/dsh-loom/`, written
  atomically, with corrupt payloads quarantined rather than crashed on.
- **Tools**: `list_projects`, `index_status`, `index_repository`,
  `get_graph_schema`.
- **Panel**: project cards with live index progress, per-project health,
  language mix, largest files, and index scope/caps in Settings.

## Install

From a local checkout:

```powershell
# in the DSH profile that should load it
dsh plugin add "D:\Pi-Project\CodeBasePlugin"
```

or, from the harness itself, `plugin_manager` with
`{ "action": "install_bundle", "target": "<absolute path>" }`. Loom inserts one
row into `cordis.patch.yml` and needs no configuration.

## Use

Ask the agent:

- "Index D:\work\my-service, then list the projects you know about."
- "What's the index status of my-service?"
- "Show me the graph schema Loom exposes."

Or open the **Loom** entry in the sidebar to index from the panel, watch the run
progress live, and edit scope/excludes in Settings.

## Layout

```
src/host/     00-imports → 10-util → 20-graph → 30-store → 40-walk
              42/43/44 extractors → 46-resolve → 48-indexer
              80-tools → 85-routes → 99-exports
src/client/   00-core → 10-store → 20-overview → 25-settings → 80-app → 90-register
build.mjs     concatenates the parts into lib/index.js and lib/client.js
tests/        fake-ctx harness + smoke suite over the real HTTP handler
```

The build is a concatenator, not a bundler: every part is a plain script in the
same scope, so the host half is one ES module and the client half is one
`__ModuleLoader__` factory. No runtime dependency beyond `node:*` and the
harness's own React.

## Develop

```powershell
npm run build   # lib/index.js + lib/client.js
npm test        # build, then the smoke suite (44 checks)
```

The smoke suite mounts the real host module against a fake context, indexes a
temp repository through the actual HTTP handler, and reads the graph back — it
never touches your own store.

## Licence

MIT © 2026 santera-pixel
