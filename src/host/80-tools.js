// Loom host half — the agent-facing tools.
//
// Registration mirrors the harness contract verified on this build:
//
//   ctx.tools.register({ name, description, parameters, output: { schema, render }, execute })
//
// `render` is what the model actually reads: the registry turns it into the tool
// result content, so every renderer repeats the complete facts (ids, roots,
// counts, next step) instead of a UI-oriented snippet.
//
// The scaffold registers the four tools whose backends exist (list_projects,
// index_status, index_repository, get_graph_schema). The remaining thirteen are
// registered as their query layers land, so a tool never advertises work it
// cannot do.

/** Group digits for readable counts ("12,331"). */
function groupDigits(value) {
  return String(Math.trunc(Number(value) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

/** "3s ago" / "2h ago" / "—" for a millisecond timestamp. */
function formatAge(timestamp) {
  if (!timestamp || typeof timestamp !== 'number') return '—'
  const delta = Math.max(0, nowMs() - timestamp)
  if (delta < 60_000) return `${Math.max(1, Math.round(delta / 1000))}s ago`
  if (delta < 3_600_000) return `${Math.round(delta / 60_000)}m ago`
  if (delta < 86_400_000) return `${Math.round(delta / 3_600_000)}h ago`
  return `${Math.round(delta / 86_400_000)}d ago`
}

/** Shared schema fragment: an object argument block. */
function objectSchema(properties, required = []) {
  return { type: 'object', properties, required, additionalProperties: false }
}

/** Read a string arg or throw a message the model can act on. */
function argString(args, name, options = {}) {
  const value = args?.[name]
  if (value === undefined || value === null || String(value).trim() === '') {
    if (options.optional === true) return undefined
    throw new Error(`argument "${name}" is required${options.hint ? ` (${options.hint})` : ''}`)
  }
  return String(value).trim()
}

/** Read an integer arg with bounds. */
function argInt(args, name, fallback, minimum, maximum) {
  return clampInt(args?.[name], minimum, maximum, fallback)
}

/** Register the tools whose backends exist. Returns the disposers. */
function registerLoomTools(ctx, store) {
  const disposers = []

  disposers.push(
    ctx.tools.register({
      name: 'list_projects',
      description:
        'List the codebases Loom has indexed, newest first. Returns each project id, name, absolute root, ' +
        'status (idle/indexing/error), file and symbol counts, and when it was last indexed. ' +
        'Use the project id with the other Loom tools (search_graph, get_file_outline, trace_path, …). ' +
        'Paging: limit (default 20, max 100) and offset.',
      parameters: objectSchema({
        detail: {
          type: 'string',
          enum: ['summary', 'stats'],
          description: '"summary" (default) omits per-language detail; "stats" adds languages and top files.',
        },
        limit: { type: 'integer', description: 'Max projects to return (default 20, max 100).' },
        offset: { type: 'integer', description: 'Projects to skip (default 0).' },
      }),
      output: {
        schema: {},
        render(args, value) {
          const detail = args?.detail === 'stats' ? 'stats' : 'summary'
          if (value.total === 0) {
            return [
              {
                type: 'text',
                text:
                  'No projects indexed yet.\n' +
                  'Call index_repository with the absolute root of a codebase (for example the current workspace) to build the first graph.',
              },
            ]
          }
          const lines = [`Loom projects (${value.projects.length} of ${value.total}, ${detail}):`]
          for (const project of value.projects) {
            const flags = [project.status]
            if (project.status === 'error') flags.push('error:' + trimText(project.error, 120))
            lines.push(
              `- ${project.name}  [${flags.join(', ')}]  ${groupDigits(project.files)} files · ${groupDigits(project.nodes)} nodes · ${groupDigits(project.edges)} edges · indexed ${formatAge(project.lastIndexedAt)}`,
            )
            lines.push(`  id: ${project.id}`)
            lines.push(`  root: ${project.root}`)
            if (detail === 'stats') {
              const languages = Object.entries(project.languages ?? {})
                .sort((left, right) => right[1] - left[1])
                .slice(0, 6)
                .map(([language, count]) => `${language} ${count}`)
                .join(', ')
              if (languages !== '') lines.push(`  languages: ${languages}`)
            }
          }
          if (value.total > value.projects.length) {
            lines.push(`Next page: offset=${value.offset + value.projects.length}.`)
          }
          lines.push('Next: get_graph_schema for labels/edges, or search_graph with a project id.')
          return [{ type: 'text', text: lines.join('\n') }]
        },
      },
      async execute(args) {
        await store.load()
        const limit = argInt(args, 'limit', 20, 1, 100)
        const offset = argInt(args, 'offset', 0, 0, 1_000_000)
        const all = store.listProjects()
        const page = all.slice(offset, offset + limit).map((project) => ({
          id: project.id,
          name: project.name,
          root: project.root,
          status: project.status,
          files: project.files,
          nodes: project.nodes,
          edges: project.edges,
          lastIndexedAt: project.lastIndexedAt,
          durationMs: project.durationMs,
          error: project.error,
          languages: project.languages,
        }))
        return { total: all.length, offset, projects: page }
      },
    }),
  )

  disposers.push(
    ctx.tools.register({
      name: 'index_status',
      description:
        'Live indexing status for one project or all of them: phase (walking/extracting/linking/saving), ' +
        'files processed vs total, symbol count, elapsed time, last error. Poll this after index_repository ' +
        'when you did not pass wait:true.',
      parameters: objectSchema({
        project: {
          type: 'string',
          description: 'Project id, absolute root, or project name. Omit to get every project.',
        },
      }),
      output: {
        schema: {},
        render(args, value) {
          if (value.projects.length === 0) {
            return [{ type: 'text', text: 'No project matched. Call list_projects to see ids and roots.' }]
          }
          const lines = []
          for (const entry of value.projects) {
            const run = entry.run
            if (run !== undefined && run.phase !== 'done' && run.phase !== 'failed' && run.phase !== 'cancelled') {
              const progress = run.filesTotal > 0 ? `${run.filesDone}/${run.filesTotal}` : `${run.filesSeen} found`
              lines.push(
                `${entry.name} (${entry.id}): ${run.phase} · ${progress} files · ${groupDigits(run.symbols)} symbols · ${Math.round(run.durationMs / 1000)}s elapsed`,
              )
            } else if (entry.status === 'error') {
              lines.push(`${entry.name} (${entry.id}): error — ${trimText(entry.error, 300)}`)
              lines.push(`  root: ${entry.root}`)
            } else {
              lines.push(
                `${entry.name} (${entry.id}): ${entry.status} · ${groupDigits(entry.files)} files · ${groupDigits(entry.nodes)} nodes · ${groupDigits(entry.edges)} edges · last index ${formatAge(entry.lastIndexedAt)} (${Math.round(entry.durationMs / 1000)}s)`,
              )
              lines.push(`  root: ${entry.root}`)
            }
            if (run !== undefined && run.finishedAt > 0) {
              lines.push(`  last run: ${run.phase}${run.error === '' ? '' : ` — ${trimText(run.error, 200)}`}`)
            }
          }
          return [{ type: 'text', text: lines.join('\n') }]
        },
      },
      async execute(args) {
        await store.load()
        const reference = argString(args, 'project', { optional: true })
        let entries
        if (reference === undefined) {
          entries = store.listProjects()
        } else {
          const project = store.findProject(reference)
          if (project === undefined) return { projects: [] }
          entries = [project]
        }
        return {
          projects: entries.map((project) => ({ ...project, run: getRun(project.id) })),
        }
      },
    }),
  )

  disposers.push(
    ctx.tools.register({
      name: 'index_repository',
      description:
        'Index a codebase into Loom’s graph: walks the tree (skipping node_modules/.git/build artifacts and ' +
        'oversized files), extracts symbols/imports/calls, resolves imports to files or packages, and persists ' +
        'the graph. Long-running: by default it returns immediately with a run id — poll index_status, or pass ' +
        'wait:true (waits up to 120s). Re-running replaces the previous graph in place; unchanged symbols keep ' +
        'their ids. Pass projectId to refresh an existing project, or omit it to derive the id from the root path.',
      parameters: objectSchema({
        root: { type: 'string', description: 'Absolute path of the repository root to index.' },
        name: { type: 'string', description: 'Display name (defaults to the directory name).' },
        projectId: { type: 'string', description: 'Refresh an existing project id instead of deriving one.' },
        wait: { type: 'boolean', description: 'Wait for the run to finish (up to 120s) before returning. Default false.' },
        settings: {
          type: 'object',
          description: 'Optional overrides: excludes (globs), maxFiles, maxFileSizeKb, includeHidden, indexTests.',
          additionalProperties: true,
        },
      }, ['root']),
      timeoutMs: 150_000,
      output: {
        schema: {},
        render(args, value) {
          const lines = [
            `${value.project.name} (${value.project.id}) — indexing ${value.started ? 'started' : 'complete'}`,
            `root: ${value.project.root}`,
          ]
          if (value.run !== undefined) {
            lines.push(
              `run: ${value.run.id} · ${value.run.phase}` +
                (value.run.filesTotal > 0 ? ` · ${value.run.filesDone}/${value.run.filesTotal} files` : '') +
                (value.run.finishedAt > 0 ? ` · ${Math.round(value.run.durationMs / 1000)}s` : ''),
            )
            if (value.run.error !== '') lines.push(`error: ${trimText(value.run.error, 400)}`)
          }
          if (value.report !== undefined) {
            const report = value.report
            lines.push(
              `result: ${groupDigits(report.files)} files (${groupDigits(report.skipped)} skipped${report.truncated ? ', TRUNCATED by maxFiles' : ''}) · ` +
                `${groupDigits(value.project.nodes)} nodes · ${groupDigits(value.project.edges)} edges · ${groupDigits(report.symbols)} symbols`,
            )
            if (report.unresolvedImports > 0) lines.push(`unresolved imports: ${report.unresolvedImports} (see check_index_coverage)`)
            if (report.overNodeCap) lines.push('warning: node cap reached; some symbols were folded')
          }
          lines.push(
            value.started
              ? 'Next: index_status with this project id (or wait and call it again).'
              : 'Next: search_graph or get_file_outline with this project id.',
          )
          return [{ type: 'text', text: lines.join('\n') }]
        },
      },
      async execute(args) {
        await store.load()
        const root = argString(args, 'root')
        const started = await startIndex(store, {
          root,
          name: args?.name,
          projectId: args?.projectId,
          settings: args?.settings,
        })
        if (args?.wait !== true) {
          return { project: started.project, run: started.run, started: true }
        }
        const run = await waitForIndex(store, started.project.id)
        const project = store.getProject(started.project.id)
        return { project, run, started: false, report: run?.report }
      },
    }),
  )

  disposers.push(
    ctx.tools.register({
      name: 'get_graph_schema',
      description:
        'Describe Loom’s graph: the 28 node labels, the edge types, node/edge properties, and the qualified-name ' +
        'format. Call this before writing a query_graph or interpreting search results.',
      parameters: objectSchema({}),
      output: {
        schema: {},
        render(args, value) {
          const lines = [
            'Loom graph schema',
            `node labels (${value.labels.length}): ${value.labels.join(', ')}`,
            `edge types (${value.edgeTypes.length}): ${value.edgeTypes.join(', ')}`,
            `node properties: ${value.properties.node.join(', ')}`,
            `edge properties: ${value.properties.edge.join(', ')}`,
            `qualified name: ${value.qualifiedName}`,
          ]
          return [{ type: 'text', text: lines.join('\n') }]
        },
      },
      async execute() {
        await store.load()
        return graphSchemaSummary()
      },
    }),
  )

  return disposers
}
