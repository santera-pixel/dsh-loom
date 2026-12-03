// Loom host half, the seventeen model-facing tools.
//
// `output.render` is the only thing a model ever sees, so every renderer repeats
// the facts the model needs to decide the next call (ids, roots, counts, and an
// explicit "Next:" hint). The raw JSON stays internal.

const TOOL_DEFAULT_LIMIT = 30
const TOOL_MAX_LIMIT = 200

function groupDigits(value) {
  const text = String(value ?? '')
  return text.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

function formatAge(iso) {
  if (typeof iso !== 'string') return 'never'
  const delta = Date.now() - Date.parse(iso)
  if (!Number.isFinite(delta)) return 'never'
  const minutes = Math.floor(delta / 60000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  return `${Math.floor(hours / 24)}d ago`
}

function objectSchema(properties, required = []) {
  return { type: 'object', properties, required, additionalProperties: false }
}

function argString(args, key, fallback = '') {
  const value = args !== null && typeof args === 'object' ? args[key] : undefined
  return typeof value === 'string' ? value.trim() : fallback
}

function argInt(args, key, fallback) {
  const value = args !== null && typeof args === 'object' ? args[key] : undefined
  const number = Number(value)
  return Number.isFinite(number) ? Math.trunc(number) : fallback
}

function argBool(args, key, fallback = false) {
  const value = args !== null && typeof args === 'object' ? args[key] : undefined
  return typeof value === 'boolean' ? value : fallback
}

function textBlocks(text) {
  return [{ type: 'text', text }]
}

/** The newest project, used when a tool call omits `project`. */
function defaultProject(store) {
  const projects = store.listProjects()
  return projects.length > 0 ? projects[0] : undefined
}

function requireProject(store, reference) {
  const project = reference === '' ? defaultProject(store) : store.findProject(reference)
  if (project === undefined) {
    throw new Error(reference === '' ? 'no project has been indexed yet, call index_repository first' : `unknown project: ${reference}`)
  }
  return project
}

/** Shared line for "where am I" in renders. */
function projectLine(project) {
  return `${project.name} (${project.id}), ${formatAge(project.lastIndexedAt)}, ${groupDigits(project.nodes)} nodes / ${groupDigits(project.edges)} edges / ${groupDigits(project.files)} files`
}

function registerLoomTools(ctx, store) {
  const disposers = []
  // Renderers that already explain their own error values.
  const ERROR_AWARE = new Set(['trace_path', 'detect_changes'])
  const register = (definition) => {
    const execute = definition.execute
    const render = definition.output && typeof definition.output.render === 'function' ? definition.output.render : undefined
    const wrapped = {
      ...definition,
      async execute(args) {
        try {
          const value = await execute(args)
          if (value !== null && typeof value === 'object' && typeof value.error === 'string' && value.code === undefined) value.code = 'invalid_arguments'
          return value
        } catch (error) {
          // Tools answer with a structured value instead of throwing raw.
          return { error: errorText(error), code: error !== null && typeof error === 'object' && typeof error.code === 'string' ? error.code : 'invalid_arguments' }
        }
      },
    }
    if (render !== undefined) {
      wrapped.output = {
        ...definition.output,
        render(args, value) {
          if (!ERROR_AWARE.has(definition.name) && value !== null && typeof value === 'object' && typeof value.error === 'string') {
            return textBlocks(`Error: ${value.error}`)
          }
          return render(args, value)
        },
      }
    }
    disposers.push(ctx.tools.register(wrapped))
  }

  // 1 ─ index_repository
  register({
    name: 'index_repository',
    description:
      'Index a repository into the Loom graph: walks the tree, extracts symbols/imports/calls/heritage for 11 languages, and persists a crash-safe JSON graph per project. Re-indexing a known root refreshes it in place.',
    parameters: objectSchema(
      {
        root: { type: 'string', description: 'Absolute path of the repository root.' },
        name: { type: 'string', description: 'Display name; defaults to the directory name.' },
        projectId: { type: 'string', description: 'Refresh this project id instead of deriving one.' },
        wait: { type: 'boolean', description: 'Wait for the run to finish (default false).' },
        settings: { type: 'object', description: 'Per-run overrides: excludes[], maxFiles, maxNodes, maxFileSizeKb, includeHidden, indexTests, respectGitignore.' },
      },
      ['root'],
    ),
    timeoutMs: 150000,
    output: {
      schema: {},
      render(args, value) {
        const run = value.run
        if (value.status === 'queued') {
          return textBlocks([`Indexing ${value.project.root} in the background.`, `Project: ${value.project.name} (${value.project.id})`, `Run: ${run.id}`, `Next: index_status with project "${value.project.id}".`].join('\n'))
        }
        const report = run.report === undefined ? {} : run.report
        const lines = [
          `Indexed ${value.project.name} (${value.project.id}) in ${run.durationMs} ms.`,
          `Root: ${value.project.root}`,
          `Files: ${run.filesSeen} seen, ${run.filesTotal} indexed${report.skipped > 0 ? `, ${report.skipped} skipped` : ''}${report.skippedGitignored > 0 ? ` (${report.skippedGitignored} by .gitignore)` : ''}${report.truncated ? ' (truncated at maxFiles)' : ''}`,
          `Graph: ${groupDigits(run.nodes)} nodes, ${groupDigits(run.edges)} edges, ${groupDigits(run.symbols)} symbols`,
        ]
        if (report.overNodeCap === true) lines.push('Capped: the graph stopped at maxNodes, so files after the cap are partial. Raise maxNodes for the full index.')
        if (report.unresolvedImports > 0 || report.unresolvedCalls > 0) lines.push(`Unresolved: ${report.unresolvedImports} imports, ${report.unresolvedCalls} calls`)
        if (report.extractorErrors > 0) lines.push(`Extractor errors: ${report.extractorErrors}`)
        for (const warning of (run.warnings === undefined ? [] : run.warnings).slice(0, 5)) lines.push(`Warning: ${warning}`)
        if (run.phase === 'failed') lines.push(`Run failed: ${run.error === undefined || run.error === '' ? 'unknown error' : run.error}`)
        lines.push(`Next: get_architecture with project "${value.project.id}".`)
        return textBlocks(lines.join('\n'))
      },
    },
    async execute(args) {
      await store.load()
      const root = argString(args, 'root')
      if (root === '') throw new Error('root is required (an absolute directory path)')
      if (!isAbsolute(root)) throw new Error(`root must be absolute: ${root}`)
      const wait = argBool(args, 'wait', false)
      const settings = args !== null && typeof args === 'object' && args.settings !== null && typeof args.settings === 'object' ? args.settings : {}
      const started = await startIndex(store, { root, name: argString(args, 'name'), projectId: argString(args, 'projectId'), settings })
      if (!wait) {
        return {
          status: 'queued',
          project: started.project,
          run: publicRun(started.run),
        }
      }
      const run = await waitForIndex(store, started.project.id)
      const project = store.getProject(started.project.id) ?? started.project
      return { status: 'done', project, run: publicRun(run) }
    },
  })

  // 2 ─ list_projects
  register({
    name: 'list_projects',
    description: 'List indexed projects with node/edge/file counts. Use detail "stats" for label and edge-type breakdowns.',
    parameters: objectSchema({
      detail: { type: 'string', enum: ['summary', 'stats'], description: 'summary (default) or stats.' },
      limit: { type: 'integer', description: 'Page size, 1–100 (default 20).' },
      offset: { type: 'integer', description: 'Rows to skip.' },
    }),
    output: {
      schema: {},
      render(args, value) {
        if (value.total === 0) return textBlocks('No projects indexed yet. Next: index_repository with an absolute root.')
        const lines = [`${value.total} project${value.total === 1 ? '' : 's'} (showing ${value.projects.length}):`, '']
        for (const project of value.projects) {
          lines.push(`• ${projectLine(project)}`)
          if (project.stats !== undefined) {
            const labels = Object.entries(project.stats.byLabel ?? {}).sort((left, right) => right[1] - left[1]).slice(0, 6).map(([label, count]) => `${label} ${count}`)
            lines.push(`  labels: ${labels.join(', ')}`)
          }
        }
        if (value.nextOffset !== undefined) lines.push('', `Next: list_projects offset ${value.nextOffset}.`)
        return textBlocks(lines.join('\n'))
      },
    },
    async execute(args) {
      await store.load()
      const detail = argString(args, 'detail', 'summary') === 'stats' ? 'stats' : 'summary'
      const limit = clampInt(argInt(args, 'limit', 20), 1, 100, 20)
      const offset = clampInt(argInt(args, 'offset', 0), 0, 100000, 0)
      const all = store.listProjects()
      const page = all.slice(offset, offset + limit)
      const projects = page.map((project) => {
        const entry = { id: project.id, name: project.name, root: project.root, status: project.status, nodes: project.nodes, edges: project.edges, files: project.files, symbols: project.symbols, lastIndexedAt: project.lastIndexedAt }
        if (detail === 'stats' && project.nodes > 0) {
          const graph = store.graphCache?.get?.(project.id)
          if (graph !== undefined && graph !== null) entry.stats = graph.stats()
        }
        return entry
      })
      const nextOffset = offset + limit < all.length ? offset + limit : undefined
      return { total: all.length, projects, detail, nextOffset }
    },
  })

  // 3 ─ index_status
  register({
    name: 'index_status',
    description: 'Current indexing state. With a project id, reports that project and any live run; without one, reports every project.',
    parameters: objectSchema({ project: { type: 'string', description: 'Project id, root path, or name.' } }),
    output: {
      schema: {},
      render(args, value) {
        if (value.project !== undefined) {
          const lines = [projectLine(value.project), `Status: ${value.project.status}, indexed ${formatAge(value.project.lastIndexedAt)}`]
          if (value.run !== undefined) lines.push(`Run: ${value.run.id}, ${value.run.phase}, ${value.run.filesDone}/${value.run.filesTotal || '?'} files`)
          lines.push(`Languages: ${Object.entries(value.project.languages ?? {}).map(([language, count]) => `${language} ${count}`).join(', ') || 'none recorded'}`)
          return textBlocks(lines.join('\n'))
        }
        if (value.projects.length === 0) return textBlocks('No projects indexed yet.')
        const lines = value.projects.map((project) => `• ${project.id}: ${project.status}, ${groupDigits(project.nodes)} nodes, ${formatAge(project.lastIndexedAt)}`)
        return textBlocks([`${value.projects.length} project(s):`, ...lines].join('\n'))
      },
    },
    async execute(args) {
      await store.load()
      const reference = argString(args, 'project')
      if (reference === '') {
        return { projects: store.listProjects() }
      }
      const project = requireProject(store, reference)
      const run = getRun(project.id)
      return { project, run: run === undefined ? undefined : publicRun(run) }
    },
  })

  // 4 ─ get_graph_schema
  register({
    name: 'get_graph_schema',
    description: 'Describe the graph: the 28 node labels, the 36 edge types, the qualified-name format, and the Cypher subset the query tool accepts.',
    parameters: objectSchema({}),
    output: {
      schema: {},
      render(args, value) {
        const schema = value.schema
        return textBlocks([
          `Loom graph schema v${schema.version}`,
          `Qualified names: ${schema.qualifiedName} (project id, path segments without extension, scope chain, name)`,
          `Node labels (${schema.labels.length}): ${schema.labels.join(', ')}`,
          `Edge types (${schema.edgeTypes.length}): ${schema.edgeTypes.join(', ')}`,
          `Node properties: ${schema.properties.node.join(', ')}; edge properties: ${schema.properties.edge.join(', ')}`,
          'Cypher subset: MATCH … [WHERE] … RETURN [DISTINCT], labelled patterns, -[:TYPE]-> / <-[:TYPE]- / -[:TYPE]-, variable-length *1..6, count/sum/avg/min/max/collect, ORDER BY / SKIP / LIMIT, functions labels/type/id/keys/properties/toLower/toUpper/trim/substring/replace/size/coalesce/abs/round.',
        ].join('\n'))
      },
    },
    async execute() {
      await store.load()
      return { schema: graphSchemaSummary() }
    },
  })

  // 5 ─ search_graph
  register({
    name: 'search_graph',
    description: 'Rank graph nodes against a name, qualified name, signature, or doc text. Returns symbol matches with file, line, label, and a score breakdown.',
    parameters: objectSchema({
      query: { type: 'string', description: 'What to search for.' },
      project: { type: 'string', description: 'Project id, root, or name (defaults to the newest).' },
      limit: { type: 'integer', description: '1–200 (default 30).' },
      labels: { type: 'array', items: { type: 'string' }, description: 'Restrict to these node labels.' },
      file: { type: 'string', description: 'Restrict to a file path, prefix, basename, or glob.' },
      exportedOnly: { type: 'boolean', description: 'Only exported symbols.' },
    }, ['query']),
    output: {
      schema: {},
      render(args, value) {
        if (value.total === 0) return textBlocks(`No matches for ${JSON.stringify(value.query)}. Next: search_code to grep file contents, or search_graph with a broader term.`)
        const lines = [`${value.total} match(es) for ${JSON.stringify(value.query)} in ${value.project.name}${value.truncated ? ' (truncated)' : ''}:`, '']
        for (const hit of value.results) {
          lines.push(`• ${hit.node.qname} [${hit.node.label}] ${hit.node.file}:${hit.node.line}, score ${hit.score}`)
          if (hit.why !== undefined) lines.push(`  ${hit.why}`)
        }
        lines.push('', `Next: get_code_snippet with reference "${value.results[0].node.qname}", or trace_path from it.`)
        return textBlocks(lines.join('\n'))
      },
    },
    async execute(args) {
      await store.load()
      const query = argString(args, 'query')
      if (query === '') throw new Error('query is required')
      const project = requireProject(store, argString(args, 'project'))
      const graph = await store.openGraph(project.id)
      if (graph === undefined) throw new Error(`project ${project.id} has no graph yet`)
      const labels = Array.isArray(args?.labels) ? args.labels.filter((label) => typeof label === 'string') : undefined
      const result = searchGraph(graph, {
        query,
        limit: clampInt(argInt(args, 'limit', TOOL_DEFAULT_LIMIT), 0, TOOL_MAX_LIMIT, TOOL_DEFAULT_LIMIT),
        labels,
        file: argString(args, 'file') || undefined,
        exportedOnly: argBool(args, 'exportedOnly', false),
        project: project.id,
      })
      return { project: { id: project.id, name: project.name }, ...result }
    },
  })

  // 6 ─ get_code_snippet
  register({
    name: 'get_code_snippet',
    description: 'Read the source of one symbol (or a file:line target), with a configurable number of surrounding lines.',
    parameters: objectSchema({
      reference: { type: 'string', description: 'Qualified name, unique bare name, or node id.' },
      project: { type: 'string', description: 'Project id, root, or name (defaults to the newest).' },
      context: { type: 'integer', description: 'Extra lines before and after, 0–40 (default 3).' },
    }, ['reference']),
    output: {
      schema: {},
      render(args, value) {
        if (value.snippet === undefined) return textBlocks(`No source found for ${JSON.stringify(value.reference)}. Next: search_graph to resolve the reference.`)
        const head = value.node === undefined ? value.reference : `${value.node.qname} [${value.node.label}]`
        const lines = [`${head} ${value.snippet.file ?? value.file}:${value.snippet.startLine}-${value.snippet.endLine}${value.snippet.truncated ? ' (truncated)' : ''}`]
        lines.push('```', value.snippet.text, '```')
        return textBlocks(lines.join('\n'))
      },
    },
    async execute(args) {
      await store.load()
      const reference = argString(args, 'reference')
      if (reference === '') throw new Error('reference is required')
      const project = requireProject(store, argString(args, 'project'))
      const graph = await store.openGraph(project.id)
      if (graph === undefined) throw new Error(`project ${project.id} has no graph yet`)
      const snippet = await getCodeSnippet(graph, project.root, reference, { context: clampInt(argInt(args, 'context', 3), 0, 40, 3) })
      if (snippet === undefined) return { reference, snippet: undefined }
      return { reference, node: snippet.node, file: snippet.file, snippet, truncated: snippet.truncated }
    },
  })

  // 7 ─ get_file_outline
  register({
    name: 'get_file_outline',
    description: 'List the symbols of one file in source order, with nesting depth and signatures.',
    parameters: objectSchema({
      file: { type: 'string', description: 'Repository-relative file path.' },
      project: { type: 'string', description: 'Project id, root, or name (defaults to the newest).' },
      label: { type: 'string', description: 'Only this node label.' },
      limit: { type: 'integer', description: '1–2000 (default 500).' },
    }, ['file']),
    output: {
      schema: {},
      render(args, value) {
        if (value.entries.length === 0) return textBlocks(`No symbols indexed for ${value.file}. Next: search_code or index the repository.`)
        const lines = [`${value.file}, ${value.entries.length} symbol(s):`]
        for (const entry of value.entries) {
          lines.push(`${'  '.repeat(entry.depth)}${entry.line}: ${entry.label} ${entry.name}${entry.signature === '' ? '' : ` ${entry.signature}`}`)
        }
        return textBlocks(lines.join('\n'))
      },
    },
    async execute(args) {
      await store.load()
      const file = argString(args, 'file')
      if (file === '') throw new Error('file is required')
      const project = requireProject(store, argString(args, 'project'))
      const graph = await store.openGraph(project.id)
      if (graph === undefined) throw new Error(`project ${project.id} has no graph yet`)
      const result = outlineFile(graph, file, {
        label: argString(args, 'label') || undefined,
        limit: clampInt(argInt(args, 'limit', 500), 1, 2000, 500),
      })
      return { file, ...result }
    },
  })

  // 8 ─ search_code
  register({
    name: 'search_code',
    description: 'Grep indexed files (literal by default, regex opt-in) and return matching lines with context.',
    parameters: objectSchema({
      pattern: { type: 'string', description: 'Text or regex to find.' },
      project: { type: 'string', description: 'Project id, root, or name (defaults to the newest).' },
      regex: { type: 'boolean', description: 'Treat pattern as a regular expression.' },
      caseSensitive: { type: 'boolean', description: 'Case-sensitive match (default false).' },
      glob: { type: 'string', description: 'Restrict to matching files, e.g. src/**/*.ts.' },
      contextLines: { type: 'integer', description: 'Lines of context, 0–10 (default 2).' },
      limit: { type: 'integer', description: '1–500 matches (default 50).' },
      offset: { type: 'integer', description: 'Matches to skip before this page (default 0). Use nextOffset from the previous page.' },
    }, ['pattern']),
    output: {
      schema: {},
      render(args, value) {
        if (value.matches.length === 0) {
          const where = value.offset > 0 ? ` past offset ${value.offset}` : ''
          return textBlocks(`No matches for ${JSON.stringify(value.pattern)}${where}${value.skipped > 0 ? ` (${value.skipped} files skipped)` : ''}.`)
        }
        const fileCount = new Set(value.matches.map((match) => match.file)).size
        const scannedNote = `${value.scanned} file(s) scanned${value.skipped > 0 ? `, ${value.skipped} skipped` : ''}`
        const range = value.offset > 0 ? ` from offset ${value.offset}` : ''
        const lines = [`${value.matches.length} match(es) in ${fileCount} file(s)${range} (${scannedNote}):`, '']
        for (const match of value.matches) {
          lines.push(`${match.file}:${match.line}: ${match.text}`)
          const before = match.before ?? []
          for (let index = 0; index < before.length; index += 1) lines.push(`  ${match.line - before.length + index}: ${before[index]}`)
          const after = match.after ?? []
          for (let index = 0; index < after.length; index += 1) lines.push(`  ${match.line + 1 + index}: ${after[index]}`)
        }
        if (value.truncated === true && value.nextOffset !== null) {
          lines.push('', `More matches follow. Next: search_code with offset=${value.nextOffset}.`)
        }
        return textBlocks(lines.join('\n'))
      },
    },
    async execute(args) {
      await store.load()
      const pattern = argString(args, 'pattern')
      if (pattern === '') throw new Error('pattern is required')
      const project = requireProject(store, argString(args, 'project'))
      const graph = await store.openGraph(project.id)
      if (graph === undefined) throw new Error(`project ${project.id} has no graph yet`)
      const result = await searchCode(graph, project.root, {
        pattern,
        regex: argBool(args, 'regex', false),
        caseSensitive: argBool(args, 'caseSensitive', false),
        glob: argString(args, 'glob') || undefined,
        contextLines: clampInt(argInt(args, 'contextLines', 2), 0, 10, 2),
        limit: clampInt(argInt(args, 'limit', 50), 1, 500, 50),
        offset: clampInt(argInt(args, 'offset', 0), 0, 100000, 0),
      })
      return { pattern, ...result }
    },
  })

  // 9 ─ trace_path
  register({
    name: 'trace_path',
    description: 'Find paths between two symbols. Modes: calls, usage, data_flow, cross_service, topology, deploy, run, any. Depth 1–15. Breadth-first, so the first path is the shortest.',
    parameters: objectSchema({
      from: { type: 'string', description: 'Start symbol (qualified name, bare name, or id).' },
      to: { type: 'string', description: 'End symbol (optional, omit to list everything reachable).' },
      project: { type: 'string', description: 'Project id, root, or name (defaults to the newest).' },
      mode: { type: 'string', enum: ['calls', 'usage', 'data_flow', 'cross_service', 'topology', 'deploy', 'run', 'any'], description: 'Edge family (default calls).' },
      direction: { type: 'string', enum: ['out', 'in', 'both'], description: 'Traversal direction (default out).' },
      scope: { type: 'string', enum: ['all', 'source', 'tests'], description: 'all (default), source (exclude test files), or tests only.' },
      depth: { type: 'integer', description: 'Maximum hops, 1–15 (default 6).' },
      limit: { type: 'integer', description: 'Maximum paths, 1–50 (default 10).' },
    }, ['from']),
    output: {
      schema: {},
      render(args, value) {
        if (value.error !== undefined) return textBlocks(`${value.error}. Next: search_graph to find the exact symbol.`)
        const hasTarget = value.to !== undefined && value.to !== null
        const suffix = hasTarget ? ` to ${value.to.qname}` : ''
        if (value.paths.length === 0) return textBlocks(`No ${value.mode} path from ${value.from.qname}${suffix} within ${value.depth} hops${value.truncated ? ' (truncated)' : ''}.`)
        const lines = [`${value.paths.length} ${value.mode} path(s) from ${value.from.qname}${suffix}${value.truncated ? ' (truncated)' : ''}:`]
        value.paths.forEach((path, index) => {
          lines.push(`${index + 1}. ${path.nodes.map((node) => node.qname ?? node.name).join(' → ')}`)
          const types = path.edges.map((edge) => edge.type).join(', ')
          if (types !== '') lines.push(`   via ${types}`)
        })
        return textBlocks(lines.join('\n'))
      },
    },
    async execute(args) {
      await store.load()
      const from = argString(args, 'from')
      if (from === '') throw new Error('from is required')
      const project = requireProject(store, argString(args, 'project'))
      const graph = await store.openGraph(project.id)
      if (graph === undefined) throw new Error(`project ${project.id} has no graph yet`)
      return tracePath(graph, from, argString(args, 'to'), {
        depth: clampInt(argInt(args, 'depth', 6), 1, 15, 6),
        limit: clampInt(argInt(args, 'limit', 10), 1, 50, 10),
        mode: argString(args, 'mode', 'calls'),
        direction: argString(args, 'direction', 'out'),
        scope: argString(args, 'scope', 'all'),
      })
    },
  })

  // 9b ─ trace_call_path (upstream alias)
  register({
    name: 'trace_call_path',
    description: 'Alias for trace_path (upstream codebase-memory-mcp name). Find paths between two symbols.',
    parameters: objectSchema({
      from: { type: 'string', description: 'Start symbol (qualified name, bare name, or id).' },
      to: { type: 'string', description: 'End symbol (optional, omit to list everything reachable).' },
      project: { type: 'string', description: 'Project id, root, or name (defaults to the newest).' },
      mode: { type: 'string', enum: ['calls', 'usage', 'data_flow', 'cross_service', 'topology', 'deploy', 'run', 'any'], description: 'Edge family (default calls).' },
      direction: { type: 'string', enum: ['out', 'in', 'both'], description: 'Traversal direction (default out).' },
      scope: { type: 'string', enum: ['all', 'source', 'tests'], description: 'all (default), source (exclude test files), or tests only.' },
      depth: { type: 'integer', description: 'Maximum hops, 1–15 (default 6).' },
      limit: { type: 'integer', description: 'Maximum paths, 1–50 (default 10).' },
    }, ['from']),
    output: {
      schema: {},
      render(args, value) {
        if (value.error !== undefined) return textBlocks(`${value.error}. Next: search_graph to find the exact symbol.`)
        const hasTarget = value.to !== undefined && value.to !== null
        const suffix = hasTarget ? ` to ${value.to.qname}` : ''
        if (value.paths.length === 0) return textBlocks(`No ${value.mode} path from ${value.from.qname}${suffix} within ${value.depth} hops${value.truncated ? ' (truncated)' : ''}.`)
        const lines = [`${value.paths.length} ${value.mode} path(s) from ${value.from.qname}${suffix}${value.truncated ? ' (truncated)' : ''}:`]
        value.paths.forEach((path, index) => {
          lines.push(`${index + 1}. ${path.nodes.map((node) => node.qname ?? node.name).join(' → ')}`)
          const types = path.edges.map((edge) => edge.type).join(', ')
          if (types !== '') lines.push(`   via ${types}`)
        })
        return textBlocks(lines.join('\n'))
      },
    },
    async execute(args) {
      await store.load()
      const from = argString(args, 'from')
      if (from === '') throw new Error('from is required')
      const project = requireProject(store, argString(args, 'project'))
      const graph = await store.openGraph(project.id)
      if (graph === undefined) throw new Error(`project ${project.id} has no graph yet`)
      return tracePath(graph, from, argString(args, 'to'), {
        depth: clampInt(argInt(args, 'depth', 6), 1, 15, 6),
        limit: clampInt(argInt(args, 'limit', 10), 1, 50, 10),
        mode: argString(args, 'mode', 'calls'),
        direction: argString(args, 'direction', 'out'),
        scope: argString(args, 'scope', 'all'),
      })
    },
  })

  // 10 ─ detect_changes
  register({
    name: 'detect_changes',
    description: 'Map a git diff (HEAD by default) to changed symbols, their callers, and a risk level. Tests are excluded unless scope is "tests".',
    parameters: objectSchema({
      project: { type: 'string', description: 'Project id, root, or name (defaults to the newest).' },
      base: { type: 'string', description: 'Git revision to diff against (default HEAD).' },
      callerDepth: { type: 'integer', description: 'Caller hops, 1–5 (default 2).' },
      scope: { type: 'string', enum: ['all', 'tests'], description: 'all (default) or tests only.' },
    }),
    output: {
      schema: {},
      render(args, value) {
        if (value.available === false) return textBlocks(`Git diff unavailable: ${value.reason}. Next: compare_graphs or search_graph.`)
        const lines = [`${value.changed.length} changed symbol(s) across ${value.files.length} file(s) vs ${value.base}; risk: ${value.risk.level} (${value.risk.score}).`]
        if (value.files.length > 0) lines.push(`Files: ${value.files.slice(0, 12).join(', ')}${value.files.length > 12 ? ', …' : ''}`)
        for (const node of value.changed.slice(0, 15)) lines.push(`• ${node.qname} [${node.label}] ${node.file}:${node.line}`)
        if (value.callers.length > 0) {
          lines.push(`Callers at risk (${value.callers.length}): ${value.callers.slice(0, 10).map((entry) => entry.node.qname).join(', ')}`)
        }
        return textBlocks(lines.join('\n'))
      },
    },
    async execute(args) {
      await store.load()
      const project = requireProject(store, argString(args, 'project'))
      const graph = await store.openGraph(project.id)
      if (graph === undefined) throw new Error(`project ${project.id} has no graph yet`)
      const result = await detectChanges(graph, {
        root: project.root,
        base: argString(args, 'base', 'HEAD'),
        callerDepth: clampInt(argInt(args, 'callerDepth', 2), 1, 5, 2),
        scope: argString(args, 'scope', 'all'),
      })
      return { base: result.base, ...result }
    },
  })

  // 11 ─ query_graph
  register({
    name: 'query_graph',
    description: 'Run a read-only openCypher query over the graph: MATCH … WHERE … RETURN, relationships and variable-length paths, aggregates, ORDER BY/SKIP/LIMIT. Unsupported syntax fails with an explicit error.',
    parameters: objectSchema({
      cypher: { type: 'string', description: 'The query, e.g. MATCH (a:Function)-[:CALLS]->(b) RETURN b.name, count(*) AS hits ORDER BY hits DESC LIMIT 5.' },
      project: { type: 'string', description: 'Project id, root, or name (defaults to the newest).' },
      limit: { type: 'integer', description: 'Row ceiling, 1–5000 (default 500).' },
    }, ['cypher']),
    output: {
      schema: {},
      render(args, value) {
        if (value.rows.length === 0) return textBlocks(`0 rows${value.truncated ? ' (truncated)' : ''}. Next: get_graph_schema to see labels and edge types.`)
        const lines = [value.columns.join(' | '), value.columns.map(() => '---').join(' | ')]
        for (const row of value.rows) {
          lines.push(value.columns.map((column) => formatCypherCell(row[column])).join(' | '))
        }
        lines.push('', `${value.rowCount} row(s)${value.truncated ? ', truncated' : ''} in ${value.took} ms.`)
        return textBlocks(lines.join('\n'))
      },
    },
    async execute(args) {
      await store.load()
      const cypher = argString(args, 'cypher')
      if (cypher === '') throw new Error('cypher is required')
      const project = requireProject(store, argString(args, 'project'))
      const graph = await store.openGraph(project.id)
      if (graph === undefined) throw new Error(`project ${project.id} has no graph yet`)
      return runCypher(graph, cypher, { limit: clampInt(argInt(args, 'limit', 500), 1, 5000, 500) })
    },
  })

  // 12 ─ get_architecture
  register({
    name: 'get_architecture',
    description: 'Summarise a project: language mix, packages, routes, hotspots, dependency clusters, entry points, and the recorded ADR.',
    parameters: objectSchema({ project: { type: 'string', description: 'Project id, root, or name (defaults to the newest).' } }),
    output: {
      schema: {},
      render(args, value) {
        const lines = [projectLine(value.project), '']
        lines.push(`Languages: ${value.languages.map((entry) => `${entry.language} ${entry.files} (${entry.percent}%)`).join(', ') || 'none'}`)
        lines.push(`Packages: ${value.packages.slice(0, 10).map((entry) => `${entry.name} ${entry.files}`).join(', ') || 'none'}`)
        if (value.routes.length > 0) lines.push(`Routes: ${value.routes.slice(0, 10).map((route) => route.name).join(', ')}`)
        if (value.hotspots.length > 0) lines.push(`Hotspots: ${value.hotspots.slice(0, 8).map((hotspot) => `${hotspot.qname} (${hotspot.score ?? hotspot.callers})`).join(', ')}`)
        if (value.clusters.length > 0) lines.push(`Clusters: ${value.clusters.slice(0, 5).map((cluster) => `${cluster.label} ×${cluster.size}`).join(', ')}`)
        if (value.entryPoints.length > 0) lines.push(`Entry points: ${value.entryPoints.slice(0, 8).map((entry) => entry.qname).join(', ')}`)
        if (value.adr !== undefined && value.adr.sections.title !== '') lines.push('', `ADR: ${value.adr.sections.title} (${value.adr.sections.status})`)
        return textBlocks(lines.join('\n'))
      },
    },
    async execute(args) {
      await store.load()
      const project = requireProject(store, argString(args, 'project'))
      const graph = await store.openGraph(project.id)
      if (graph === undefined) throw new Error(`project ${project.id} has no graph yet`)
      const architecture = computeArchitecture(graph)
      // Churn is optional: a tree that is not a git repository simply scores on
      // fan-in and fan-out alone.
      const churn = await churnByFile(project.root)
      if (churn.size > 0) {
        for (const hotspot of architecture.hotspots) {
          hotspot.churn = churn.get(String(hotspot.file ?? '')) ?? 0
          hotspot.score = hotspot.callers * 2 + hotspot.calls + hotspot.churn
          hotspot.why = `${hotspot.callers} caller(s) ×2 + ${hotspot.calls} outgoing + ${hotspot.churn} commit(s)/90d`
        }
        architecture.hotspots.sort((left, right) => right.score - left.score || right.callers - left.callers || (left.qname < right.qname ? -1 : 1))
      }
      const adr = await readAdr(store, project.id)
      return { project, ...architecture, adr }
    },
  })

  // 13 ─ check_index_coverage
  register({
    name: 'check_index_coverage',
    description: 'Report how much of the repository the graph actually covers: files with symbols, symbols without a file, edges per file, and extraction errors.',
    parameters: objectSchema({ project: { type: 'string', description: 'Project id, root, or name (defaults to the newest).' } }),
    output: {
      schema: {},
      render(args, value) {
        const lines = [projectLine(value.project), '']
        lines.push(`Files: ${value.files} (${value.filesWithSymbols} with symbols, ${value.filesWithoutSymbols} empty)`)
        lines.push(`Symbol coverage: ${value.symbolCoverage}%`)
        lines.push(`Symbols without a file: ${value.symbolsWithoutFile}`)
        lines.push(`Edges per file: ${value.edgesPerFile}`)
        if (value.thinFiles.length > 0) lines.push(`Thinnest files: ${value.thinFiles.join(', ')}`)
        for (const entry of (value.skipped ?? []).slice(0, 8)) lines.push(`Skipped ${entry.file}: ${entry.reason}`)
        if ((value.skippedCount ?? 0) > 8) lines.push(`… ${value.skippedCount - 8} more skipped file(s)`)
        if ((value.extractorErrorCount ?? 0) > 0) lines.push(`Extractor errors: ${value.extractorErrorCount} (first: ${JSON.stringify(value.extractorErrors[0])})`)
        return textBlocks(lines.join('\n'))
      },
    },
    async execute(args) {
      await store.load()
      const project = requireProject(store, argString(args, 'project'))
      const graph = await store.openGraph(project.id)
      if (graph === undefined) throw new Error(`project ${project.id} has no graph yet`)
      return { project, ...graphCoverage(graph, { skipped: project.skipped, extractorErrors: project.extractorErrors }) }
    },
  })

  // 14 ─ compare_graphs
  register({
    name: 'compare_graphs',
    description: 'Compare two indexed projects (or two ids) node by node: added, removed and changed qualified names, edges, and per-file counts.',
    parameters: objectSchema({
      before: { type: 'string', description: 'Project id, root, or name.' },
      after: { type: 'string', description: 'Project id, root, or name.' },
    }, ['before', 'after']),
    output: {
      schema: {},
      render(args, value) {
        const changed = value.nodes.changed === undefined ? [] : value.nodes.changed
        const lines = [`${value.before.name} → ${value.after.name}: +${value.nodes.added.length} / -${value.nodes.removed.length} / ~${changed.length} symbols, +${value.edges.added.length} / -${value.edges.removed.length} edges`]
        for (const node of value.nodes.added.slice(0, 10)) lines.push(`+ ${node.qname ?? node.name} [${node.label}]`)
        for (const node of value.nodes.removed.slice(0, 10)) lines.push(`- ${node.qname ?? node.name} [${node.label}]`)
        for (const node of changed.slice(0, 10)) lines.push(`~ ${node.qname} ${node.before.line}→${node.after.line}`)
        if (value.files.length > 0) lines.push(`Files touched: ${value.files.slice(0, 10).map((file) => `${file.file} (+${file.added}/-${file.removed}/~${file.changed ?? 0})`).join(', ')}`)
        return textBlocks(lines.join('\n'))
      },
    },
    async execute(args) {
      await store.load()
      const beforeProject = requireProject(store, argString(args, 'before'))
      const afterProject = requireProject(store, argString(args, 'after'))
      const beforeGraph = await store.openGraph(beforeProject.id)
      const afterGraph = await store.openGraph(afterProject.id)
      if (beforeGraph === undefined || afterGraph === undefined) throw new Error('both projects need a graph')
      return { before: beforeProject, after: afterProject, ...compareGraphs(beforeGraph, afterGraph) }
    },
  })

  // 15 ─ delete_project
  register({
    name: 'delete_project',
    description: 'Delete a project and its stored graph. Destructive; the tool refuses when the reference is ambiguous.',
    parameters: objectSchema({ project: { type: 'string', description: 'Project id, root, or name.' } }, ['project']),
    output: {
      schema: {},
      render(args, value) {
        return textBlocks(`Deleted project ${value.project.name} (${value.project.id}) and its graph. ${value.remaining} project(s) remain.`)
      },
    },
    async execute(args) {
      await store.load()
      const reference = argString(args, 'project')
      if (reference === '') throw new Error('project is required')
      const project = requireProject(store, reference)
      store.forgetGraph(project.id)
      await store.removeProject(project.id)
      return { project, remaining: store.listProjects().length }
    },
  })

  // 16 ─ manage_adr
  register({
    name: 'manage_adr',
    description: 'Read or write the project ADR (title, status, context, decision, consequences, alternatives). Modes: get, update, set_sections, sections.',
    parameters: objectSchema({
      mode: { type: 'string', enum: ['get', 'update', 'set_sections', 'sections'], description: 'get (default), update (merge), set_sections (replace), sections (list the schema).' },
      project: { type: 'string', description: 'Project id, root, or name (defaults to the newest).' },
      sections: { type: 'object', description: 'Section values to write.' },
      note: { type: 'string', description: 'Why the decision changed, recorded in the history.' },
    }),
    output: {
      schema: {},
      render(args, value) {
        if (value.mode === 'sections') {
          return textBlocks([`ADR sections (${value.sections.length}):`, ...value.sections.map((section) => `• ${section}`), '', 'Next: manage_adr mode "update" with a sections object.'].join('\n'))
        }
        const lines = [`ADR for ${value.project.name}: ${value.adr.sections.title || '(untitled)'}, ${value.adr.sections.status}`]
        for (const key of ['context', 'decision', 'consequences', 'alternatives']) {
          if (value.adr.sections[key] !== '') lines.push('', `${key}: ${value.adr.sections[key]}`)
        }
        if (value.changed !== undefined && value.changed.length > 0) lines.push('', `Changed: ${value.changed.join(', ')}`)
        return textBlocks(lines.join('\n'))
      },
    },
    async execute(args) {
      await store.load()
      const mode = argString(args, 'mode', 'get')
      if (!['get', 'update', 'set_sections', 'sections'].includes(mode)) {
        throw new Error(`unsupported mode: ${mode}; use get, update, set_sections or sections`)
      }
      if (mode === 'sections') return { mode, sections: ADR_SECTIONS }
      const project = requireProject(store, argString(args, 'project'))
      if (mode === 'get') return { mode, project, adr: await readAdr(store, project.id) }
      const sections = args !== null && typeof args === 'object' && args.sections !== null && typeof args.sections === 'object' ? args.sections : {}
      const note = argString(args, 'note')
      if (Object.keys(sections).length === 0) throw new Error('sections must contain at least one of: ' + ADR_SECTIONS.join(', '))
      const adr = mode === 'set_sections' ? await setAdrSections(store, project.id, sections, note) : await writeAdr(store, project.id, { sections, note })
      return { mode, project, adr, changed: adr.changed }
    },
  })

  // 17 ─ ingest_traces
  register({
    name: 'ingest_traces',
    description: 'Record observed caller → callee pairs (from runtime traces or logs) as CALLS edges tagged with the run label, so runtime behaviour joins the static graph.',
    parameters: objectSchema({
      project: { type: 'string', description: 'Project id, root, or name (defaults to the newest).' },
      run: { type: 'string', description: 'Label for this batch, e.g. a trace id.' },
      pairs: {
        type: 'array',
        description: 'Observed call pairs.',
        items: {
          type: 'object',
          properties: {
            from: { type: 'string', description: 'Caller qualified name or bare name.' },
            to: { type: 'string', description: 'Callee qualified name or bare name.' },
            count: { type: 'integer', description: 'Observed count (default 1).' },
          },
          required: ['from', 'to'],
        },
      },
    }, ['pairs']),
    output: {
      schema: {},
      render(args, value) {
        return textBlocks([
          `Ingested ${value.recorded} of ${value.pairs} pair(s) under run "${value.run}".`,
          value.unresolved.length === 0 ? 'All endpoints resolved.' : `Unresolved: ${value.unresolved.slice(0, 10).join(', ')}`,
          `Next: trace_path with mode "run" to walk observed behaviour.`,
        ].join('\n'))
      },
    },
    async execute(args) {
      await store.load()
      const project = requireProject(store, argString(args, 'project'))
      const graph = await store.openGraph(project.id)
      if (graph === undefined) throw new Error(`project ${project.id} has no graph yet`)
      const run = argString(args, 'run', `trace-${nowMs()}`)
      const pairs = Array.isArray(args?.pairs) ? args.pairs : []
      if (pairs.length === 0) throw new Error('pairs must contain at least one {from, to}')
      const unresolved = []
      let recorded = 0
      for (const pair of pairs) {
        const fromNode = graph.resolveNode(String(pair?.from ?? ''))
        const toNode = graph.resolveNode(String(pair?.to ?? ''))
        if (fromNode === undefined || toNode === undefined) {
          unresolved.push(`${pair?.from} → ${pair?.to}`)
          continue
        }
        const count = clampInt(Number(pair?.count ?? 1), 1, 1000000, 1)
        const existing = graph.outgoing(fromNode.id, ['CALLS']).find((edge) => edge.to === toNode.id && edge.props?.source === 'trace')
        if (existing !== undefined) {
          existing.props = { ...existing.props, count: (existing.props.count ?? 0) + count, run }
        } else {
          graph.addEdge(makeEdge({ type: 'CALLS', from: fromNode.id, to: toNode.id, props: { source: 'trace', run, count } }))
        }
        recorded += 1
      }
      if (recorded > 0) {
        graph.updatedAt = isoOf(nowMs())
        await store.writeGraph(project.id, graph)
        await store.patchProject(project.id, { nodes: graph.nodes.size, edges: graph.edges.size })
      }
      return { run, pairs: pairs.length, recorded, unresolved }
    },
  })

  return () => {
    for (const dispose of disposers.splice(0)) dispose()
  }
}

/** Render one cell of a Cypher result for text output. */
function formatCypherCell(value) {
  if (value === null || value === undefined) return 'null'
  if (Array.isArray(value)) return `[${value.map(formatCypherCell).join(', ')}]`
  if (typeof value === 'object') return String(value.qname ?? value.name ?? value.id ?? value.type ?? JSON.stringify(value))
  return String(value)
}

