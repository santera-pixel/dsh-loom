// Loom host half, the indexing pipeline.
//
//   walk (40) -> extract per language (42/43/44) -> build graph (46) -> persist (30)
//
// Runs are tracked in a module-level map so a tool call can start one, a UI poll
// can watch it, and a second call can cancel it. Every run is cancellable at
// batch boundaries and every failure lands in the project entry instead of
// rejecting into the void.

/** Active runs, keyed by project id. */
const INDEX_RUNS = new Map()

/** How many files are read+parsed at once. */
const EXTRACT_CONCURRENCY = 8

/**
 * Hard ceiling on what one file may cost to read, whatever `maxFileSizeKb` says.
 *
 * The setting is a user preference and it is clamped to 51200 KB, so a store
 * that once carried 50 MB lets vendored `parser.c` files through — and eight of
 * those read at once is what killed the process with
 * `FATAL ERROR: Ineffective mark-compacts near heap limit`. A source file that
 * is larger than this is not a source file a human reads; it is generated or
 * vendored, and skipping it with a named reason beats dying.
 */
const EXTRACT_MAX_BYTES = 8 * 1024 * 1024

/** Start (or restart) indexing a project. Returns once the run has started. */
async function startIndex(store, request) {
  const requested = String(request?.root ?? request?.path ?? '').trim()
  if (requested === '') {
    throw new Error('index_repository needs a repository root; pass the full path, for example C:\\work\\my-repo')
  }
  if (isAbsolute(requested) === false) {
    throw new Error(`repository root must be an absolute path, not "${requested}"; use the full path, for example C:\\work\\${basename(requested) || 'my-repo'}`)
  }
  const root = resolve(requested)
  const info = await stat(root).catch(() => undefined)
  if (info === undefined) {
    throw new Error(`path does not exist: ${root}; check the folder name, or pick one with the folder preview`)
  }
  if (!info.isDirectory()) {
    throw new Error(`path is not a directory: ${root}; index the project folder itself, not a file inside it`)
  }
  // Compare real folders, not spellings: a junction or a UNC alias of the store
  // is still the store, and `realpath` is what turns an alias into the truth.
  const [realRoot, realHome] = await Promise.all([
    realpath(root).catch(() => root),
    realpath(store.home).catch(() => store.home),
  ])
  if (isInside(realHome, realRoot)) {
    throw new Error(`refusing to index Loom’s own store directory (${root}); index a project folder instead`)
  }
  if (isInside(realRoot, realHome)) {
    throw new Error(`refusing to index a folder that contains Loom’s store: ${root}; index the project folder itself`)
  }

  const projectId = typeof request?.projectId === 'string' && request.projectId !== ''
    ? request.projectId
    : projectIdFor(root)
  const existing = store.getProject(projectId)
  // Global settings govern a run; request.settings is a one-off override and the
  // project row records what this run actually used. Reading the previous run's
  // snapshot here would silently freeze the caps at whatever they were first set
  // to, so a settings change would never reach a re-index.
  const settings = effectiveSettings({ ...store.settings, ...(request?.settings ?? {}) })
  const project = {
    id: projectId,
    name: typeof request?.name === 'string' && request.name.trim() !== ''
      ? request.name.trim()
      : existing?.name ?? basename(root),
    root,
    createdAt: existing?.createdAt ?? nowMs(),
    updatedAt: nowMs(),
    status: 'indexing',
    lastIndexedAt: existing?.lastIndexedAt ?? 0,
    durationMs: existing?.durationMs ?? 0,
    files: existing?.files ?? 0,
    nodes: existing?.nodes ?? 0,
    edges: existing?.edges ?? 0,
    languages: existing?.languages ?? {},
    error: '',
    settings,
  }
  await store.upsertProject(project)

  const run = {
    id: `run_${hashHex(`${projectId}-${nowMs()}`, 10)}`,
    projectId,
    phase: 'queued',
    startedAt: nowMs(),
    finishedAt: 0,
    filesSeen: 0,
    filesDone: 0,
    filesTotal: 0,
    symbols: 0,
    nodes: 0,
    edges: 0,
    error: '',
    cancelled: false,
    signal: { cancelled: false },
    promise: undefined,
  }
  INDEX_RUNS.set(projectId, run)
  run.promise = executeIndex(store, project, run).catch((error) => {
    run.error = errorText(error)
    run.phase = 'failed'
    run.finishedAt = nowMs()
    return store
      .patchProject(projectId, { status: 'error', error: run.error, durationMs: run.finishedAt - run.startedAt })
      .catch(() => undefined)
  })
  return { project: store.getProject(projectId), run: publicRun(run) }
}

/** The trimmed run shape the tools and routes expose. */
function publicRun(run) {
  if (run === undefined) return undefined
  return {
    id: run.id,
    projectId: run.projectId,
    phase: run.phase,
    filesSeen: run.filesSeen,
    filesDone: run.filesDone,
    filesTotal: run.filesTotal,
    symbols: run.symbols,
    nodes: run.nodes,
    edges: run.edges,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
    durationMs: (run.finishedAt || nowMs()) - run.startedAt,
    error: run.error,
    cancelled: run.cancelled,
    report: run.report,
    warnings: buildRunWarnings(run),
  }
}

/** Human-readable consequences of a finished run; also what the tool render prints. */
function buildRunWarnings(run) {
  const report = run.report
  if (report === undefined || report === null) return []
  const warnings = []
  if (report.truncated === true) {
    const at = report.truncatedAt === undefined || report.truncatedAt === '' ? '' : ` (last file: ${report.truncatedAt})`
    warnings.push(`stopped at the file cap after ${report.files} files${at}; raise maxFiles to index the rest`)
  }
  if (report.overNodeCap === true) warnings.push(`node cap reached: ${report.droppedNodes} nodes and ${report.droppedEdges} edges were not stored; raise maxNodes`)
  if (report.skippedUnreadable > 0) {
    warnings.push(`${report.skippedUnreadable} folder(s) or file(s) could not be read and were skipped`)
  }
  if (report.skippedVanished > 0) {
    warnings.push(`${report.skippedVanished} entr${report.skippedVanished === 1 ? 'y' : 'ies'} disappeared while the walk was running`)
  }
  if (report.skippedSymlinks > 0) {
    warnings.push(`${report.skippedSymlinks} symlink(s) or junction(s) were not followed`)
  }
  if (report.skippedDepth > 0) {
    warnings.push(`${report.skippedDepth} folder(s) sit deeper than the 32-level limit and were skipped`)
  }
  if (report.skippedGitignored > 0) {
    const patterns = Array.isArray(report.gitignorePatterns) && report.gitignorePatterns.length > 0
      ? ` (${report.gitignorePatterns.join(', ')}${report.gitignorePatterns.length >= 8 ? ', …' : ''})`
      : ''
    warnings.push(`${report.skippedGitignored} path(s) are ignored by .gitignore and were not indexed${patterns}`)
  }
  if (report.skippedOversized > 0) {
    warnings.push(`${report.skippedOversized} file(s) were larger than ${formatBytes(EXTRACT_MAX_BYTES)} and kept their File node only; raise maxFileSizeKb only if you mean to read generated code`)
  }
  const explained = (report.skippedUnreadable ?? 0) + (report.skippedVanished ?? 0) + (report.skippedSymlinks ?? 0) + (report.skippedDepth ?? 0) + (report.skippedGitignored ?? 0)
  const unexplained = report.skipped - explained
  if (unexplained > 0) warnings.push(`${unexplained} file(s) skipped by the walker (binary, hidden, ignored or too large)`)
  if (report.unresolvedImports > 0) warnings.push(`${report.unresolvedImports} import(s) did not resolve to a file`)
  if (report.extractorWarnings > 0) warnings.push(`${report.extractorWarnings} extractor warning(s): a construct was only partially parsed`)
  if (report.mentionsCapped > 0) {
    warnings.push(`${report.mentionsCapped} file(s) hit the ${MENTION_CAP}-mention cap; their remaining identifiers were not linked`)
  }
  if (report.extractorErrors > 0) warnings.push(`${report.extractorErrors} extractor error(s); those files kept their File node only`)
  return warnings
}

/** Request cancellation; the run stops at the next batch boundary. */
function cancelIndex(store, projectId) {
  const run = INDEX_RUNS.get(projectId)
  if (run === undefined || run.finishedAt !== 0) return undefined
  run.signal.cancelled = true
  run.cancelled = true
  run.phase = 'cancelling'
  void store.patchProject(projectId, { status: 'indexing', error: '' }).catch(() => undefined)
  return publicRun(run)
}

/** Live run (if any) for a project. */
function getRun(projectId) {
  return publicRun(INDEX_RUNS.get(projectId))
}

/** Wait for a run to settle (used by tests and by index_repository's wait flag). */
async function waitForIndex(store, projectId) {
  const run = INDEX_RUNS.get(projectId)
  if (run === undefined || run.promise === undefined) return getRun(projectId)
  await run.promise
  return getRun(projectId)
}

/** The actual pipeline. */
async function executeIndex(store, project, run) {
  const settings = effectiveSettings(project.settings)
  run.phase = 'walking'
  const walked = await walkRepository({
    root: project.root,
    settings,
    signal: run.signal,
    onFile: (count) => {
      run.filesSeen = count
    },
  })
  if (run.signal.cancelled === true) {
    await finishCancelled(store, project, run, walked)
    return
  }

  run.filesTotal = walked.files.length
  run.phase = 'extracting'
  const extracts = new Map()
  let oversized = 0
  await mapPool(walked.files, EXTRACT_CONCURRENCY, async (entry) => {
    if (run.signal.cancelled === true) return
    if (!hasExtractor(entry.language, entry.rel) && !hasMentionFallback(entry.language)) {
      run.filesDone += 1
      return
    }
    // Check the size before reading, not after: the point is to never hold the
    // bytes. `entry.size` comes from the walk's stat, so this costs nothing.
    if (entry.size > EXTRACT_MAX_BYTES) {
      oversized += 1
      extracts.set(entry.rel, {
        language: entry.language,
        file: entry.rel,
        symbols: [],
        imports: [],
        calls: [],
        error: `file is ${formatBytes(entry.size)}, over the ${formatBytes(EXTRACT_MAX_BYTES)} read limit`,
      })
      run.filesDone += 1
      return
    }
    try {
      const text = await readFile(entry.abs, 'utf8')
      extracts.set(entry.rel, extractSource(text, entry.rel, entry.language))
    } catch (error) {
      extracts.set(entry.rel, {
        language: entry.language,
        file: entry.rel,
        symbols: [],
        imports: [],
        calls: [],
        error: errorText(error),
      })
    }
    run.filesDone += 1
  })
  if (run.signal.cancelled === true) {
    await finishCancelled(store, project, run, walked)
    return
  }

  run.phase = 'linking'
  const { graph, report } = buildGraph({
    project: { id: project.id, name: project.name, root: project.root },
    files: walked.files,
    directories: walked.directories,
    extracts,
    settings,
  })
  // maxNodes is a hard budget, not a report: a generated file can add tens of
  // thousands of nodes after the walk already stopped at maxFiles.
  const capped = capGraphNodes(graph, settings.maxNodes)
  const finalGraph = capped.graph
  const overNodeCap = capped.droppedNodes > 0
  run.nodes = finalGraph.nodes.size
  run.edges = finalGraph.edges.size
  run.symbols = report.symbols

  run.phase = 'saving'
  await store.writeGraph(project.id, finalGraph)
  const finishedAt = nowMs()
  run.phase = 'done'
  run.finishedAt = finishedAt
  const skipped = walked.skipped ?? []
  const countReason = (prefix) => skipped.filter((entry) => String(entry.reason ?? '').startsWith(prefix)).length
  const gitignore = walked.gitignore ?? { files: 0, rules: 0, skipped: 0, patterns: [] }
  run.report = {
    files: walked.files.length,
    skipped: skipped.length,
    skippedUnreadable: countReason('unreadable'),
    skippedVanished: countReason('vanished'),
    skippedSymlinks: skipped.filter((entry) => String(entry.reason ?? '').startsWith('symlink')).length,
    skippedDepth: skipped.filter((entry) => entry.reason === 'directory depth limit').length,
    skippedGitignored: gitignore.skipped,
    gitignoreFiles: gitignore.files,
    gitignoreRules: gitignore.rules,
    gitignorePatterns: gitignore.patterns,
    skippedOversized: oversized,
    truncated: walked.truncated,
    truncatedAt: walked.truncatedAt ?? '',
    overNodeCap,
    droppedNodes: capped.droppedNodes,
    droppedEdges: capped.droppedEdges,
    symbols: report.symbols,
    unresolvedImports: report.unresolvedImports.length,
    unresolvedCalls: report.unresolvedCalls.length,
    extractorErrors: report.extractorErrors.length,
    extractorWarnings: report.extractorWarnings.length,
    mentions: report.mentions,
    mentionsCapped: report.mentionsCapped,
  }
  // The run's warnings are persisted with the project, not just returned once:
  // a cap hit or a skipped folder has to stay visible after the toast is gone.
  await store.patchProject(project.id, {
    status: 'idle',
    error: '',
    lastIndexedAt: finishedAt,
    durationMs: finishedAt - run.startedAt,
    files: walked.files.length,
    nodes: finalGraph.nodes.size,
    edges: finalGraph.edges.size,
    languages: report.languages,
    settings,
    skipped: (walked.skipped ?? []).slice(0, 200),
    extractorErrors: (report.extractorErrors ?? []).slice(0, 50),
    warnings: buildRunWarnings(run),
    truncated: walked.truncated === true,
  })
  return run
}

/** Persist a cancelled run's partial facts (never leave "indexing" forever). */
async function finishCancelled(store, project, run, walked) {
  run.phase = 'cancelled'
  run.finishedAt = nowMs()
  await store.patchProject(project.id, {
    status: 'idle',
    error: '',
    durationMs: run.finishedAt - run.startedAt,
    files: walked.files.length,
  }).catch(() => undefined)
}

