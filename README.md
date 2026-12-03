# Loom

Codebase memory for DeepSeek Harness.

Loom is a plugin for DeepSeek Harness. It reads a repository once, keeps what it learned in a graph,
and lets the agent ask that graph questions instead of grepping through files. A panel sits next to
the chat and shows the same thing the agent sees, so you can check its work without reading a log.

![The Loom board: projects on the left, the memory sphere in the middle, totals on the right](docs/media/board.png)

## Why it exists

An agent that has to find its way around a large repository spends most of its time reading files it
did not need. It greps for a name, opens five matches, and guesses which one matters. That is slow,
and the guess is often wrong.

Loom does the reading once. It walks the repository, pulls out the symbols and the lines that connect
them, and stores the result. After that, "who calls this function", "what breaks if I change this
file", and "where is this route handled" are lookups instead of searches.

The index lives on disk. Close the harness, come back tomorrow, and the graph is still there.

## What you get

**A graph of the repository.** Functions, methods, classes, files, folders, packages, sections,
routes, and the infrastructure around them. Twelve languages are read directly, and Dockerfiles,
compose files, Kubernetes manifests, Terraform, Makefiles, CI configs, and package manifests are
read too. Anything else is still walked and listed, just without symbols.

**Seventeen tools for the agent.** Search, call paths, change impact from a git diff, architecture
summaries, source snippets, outlines, text search, Cypher queries, and a decision record that lives
beside the index. Each one answers in text the model can act on, so it does not have to ask twice.

**A panel for you.** The graph as a point cloud you can orbit, a project list, the numbers behind the
index, and a drawer for tracing a path or reading a file's outline. Clicking a dot opens the source
behind it.

**Honest reporting.** When the walker skips a path, or an import does not resolve, the panel says so
instead of quietly dropping it. A clean run says clean.

## The panel

![A node selected on the sphere, with its source in the inspector](docs/media/board-selected.png)

The sphere is the graph. Each dot is a symbol, coloured by kind, sized by how connected it is. Drag to
orbit, scroll to zoom, click to inspect. It drifts on its own until you take hold of it, and it stops
moving entirely if your system asks for reduced motion.

| | |
| --- | --- |
| **Adding a project**: pick a folder, preview it, then index | **Tracing a path**: who reaches this function |
| ![Choosing a folder](docs/media/board-browse.png) | ![The trace drawer](docs/media/board-dossier.png) |
| **Wide screens**: three columns | **Narrow screens**: one column |
| ![Wide board](docs/media/board-wide.png) | ![Narrow board](docs/media/board-narrow.png) |

Every screenshot here was rendered from the real client bundle against a real index of this
repository. Nothing is a mockup.

## Install

```bash
dsh plugin add D:\path\to\dsh-loom
```

Then enable Loom under **Settings → Plugins** and open it from the sidebar. The plugin builds itself
on install, so there is nothing else to fetch and no separate service to run.

## Numbers

Measured on this machine, one pass, no cache:

| Repository | Files | Nodes | Edges | Time |
| --- | --- | --- | --- | --- |
| Loom itself | 105 | 1,499 | 3,001 | 0.6 s |
| A tree-sitter checkout (C and TypeScript) | 3,433 | 35,804 | 113,013 | 12.7 s |

The test suite is 30 suites and 1,793 checks, and it runs with `npm test`.

## What it does not do

Loom reads code lexically, not with a real parser. It masks comments and strings and then matches
patterns, which is why it needs no compiler, no language server, and no native binary. The trade is
that it does not follow macros, generics, or dynamic dispatch. Unresolved calls are counted and
reported, never guessed.

Re-indexing rebuilds the whole graph. There is no incremental update yet.

The store belongs to one harness process. Two windows pointed at the same store can lose a project
entry, which is a known bug with a card on it.

## Technical documentation

This page is the tour. The details live in [docs/TECHNICAL.md](docs/TECHNICAL.md): the tool list, the
HTTP routes, the storage layout, the pipeline, the graph model, the extractors, and the failure
modes. [docs/CONTRACTS.md](docs/CONTRACTS.md) is the seam document for anyone adding to the plugin,
and [docs/internals.md](docs/internals.md) explains the identity rules and the known limits.

## License

MIT © 2026 santera-pixel
