// Loom host half — change impact, path tracing and graph comparison.
//
// Three questions the tools answer:
//   trace_path      "how does A reach B?"        (bounded BFS over edge types)
//   detect_changes  "what did my edit touch?"    (git diff -> symbols -> callers)
//   compare_graphs  "what moved between two runs?" (node/edge id diff)

/** Edge types followed per trace mode. `any` is everything. */
const TRACE_MODES = Object.freeze({
  calls: ['CALLS', 'CALL_REFERENCE'],
  usage: ['USAGE', 'CALL_REFERENCE'],
  data_flow: ['DATA_FLOWS', 'WRITES'],
  cross_service: ['HTTP_CALLS', 'GRPC_CALLS', 'ASYNC_CALLS', 'EMITS', 'LISTENS_ON'],
  topology: ['CONTAINS_FOLDER', 'CONTAINS_FILE', 'DEFINES', 'DEFINES_METHOD', 'IMPORTS'],
  deploy: ['DEPLOYS', 'INFRA_MAPS', 'CONFIGURES', 'CONNECTS_TO', 'DEPENDS_ON'],
  run: ['SPAWNS', 'HANDLES', 'ASYNC_CALLS'],
  any: null,
})

/** Modes accepted by trace_path (kept in sync with the tool description). */
const TRACE_MODE_NAMES = Object.freeze(Object.keys(TRACE_MODES))

/** Resolve a mode name (or array of names) to a concrete edge-type set. */
function traceEdgeTypes(mode) {
  const names = Array.isArray(mode) ? mode : [mode]
  const types = new Set()
  for (const name of names) {
    const key = String(name ?? 'calls').toLowerCase()
    if (key === 'any') return undefined
    const list = TRACE_MODES[key]
    if (list === undefined) throw new Error(`unknown trace mode: ${name} (use ${TRACE_MODE_NAMES.join(', ')})`)
    for (const type of list) types.add(type)
  }
  return types.size === 0 ? undefined : [...types]
}

/**
 * Shortest paths from one symbol to another, bounded by depth and result count.
 * With `to` omitted the same walk lists everything reachable instead.
 *
 * BFS rather than DFS on purpose: the first path found is the shortest, and the
 * frontier cap keeps a hub function from exploding the search. Direction is
 * honoured exactly: `in` walks incoming edges only.
 */
function tracePath(graph, fromRef, toRef, options = {}) {
  const from = graph.resolveNode(fromRef)
  const targetRef = toRef === undefined || toRef === null ? '' : String(toRef).trim()
  const to = targetRef === '' ? undefined : graph.resolveNode(targetRef)
  const depth = clampInt(options.depth, 1, 15, 6)
  const limit = clampInt(options.limit, 1, 50, 10)
  const mode = String(options.mode ?? 'calls')
  const types = traceEdgeTypes(mode)
  const direction = options.direction === 'both' ? 'both' : options.direction === 'in' ? 'in' : 'out'
  if (from === undefined) return { error: `unknown start symbol: ${fromRef}`, from: null, to: null, paths: [], mode, depth }
  if (targetRef !== '' && to === undefined) return { error: `unknown target symbol: ${targetRef}`, from, to: null, paths: [], mode, depth }
  if (to !== undefined && from.id === to.id) return { from, to, paths: [{ nodes: [from], edges: [] }], depth, direction, mode, truncated: false }

  const scope = String(options.scope ?? 'all')
  const scopeAllows = (node) => {
    if (scope !== 'tests' && scope !== 'source') return true
    const isTest = looksLikeTest(String(node.file ?? ''))
    return scope === 'tests' ? isTest : !isTest
  }

  const paths = []
  const stepsOf = (step) => {
    if (direction === 'out') return graph.outgoing(step.node.id, types).map((edge) => ({ edge, other: edge.to }))
    if (direction === 'in') return graph.incoming(step.node.id, types).map((edge) => ({ edge, other: edge.from }))
    const merged = [...graph.outgoing(step.node.id, types).map((edge) => ({ edge, other: edge.to }))]
    for (const edge of graph.incoming(step.node.id, types)) merged.push({ edge, other: edge.from })
    return merged
  }
  let frontier = [{ node: from, nodes: [from], edges: [] }]
  const seen = new Set([from.id])
  let truncated = false
  for (let level = 0; level < depth; level += 1) {
    const next = []
    for (const step of frontier) {
      for (const { edge, other } of stepsOf(step)) {
        if (other === step.node.id) continue
        const node = graph.getNode(other)
        if (node === undefined) continue
        if (to !== undefined && node.id === to.id) {
          paths.push({ nodes: [...step.nodes, node], edges: [...step.edges, edge] })
          if (paths.length >= limit) break
          continue
        }
        if (seen.has(node.id)) continue
        seen.add(node.id)
        if (scopeAllows(node) === false) continue
        const path = { nodes: [...step.nodes, node], edges: [...step.edges, edge] }
        if (to === undefined) {
          paths.push(path)
          if (paths.length >= limit) {
            truncated = true
            break
          }
        }
        next.push({ node, nodes: path.nodes, edges: path.edges })
      }
      if (paths.length >= limit) break
    }
    if (paths.length >= limit || next.length === 0) break
    frontier = next
  }
  return { from, to: to === undefined ? null : to, paths, depth, direction, mode, truncated }
}

/** Parse `git diff` output into changed files with new-side line ranges. */
function parseUnifiedDiff(text) {
  const files = []
  let current
  for (const line of String(text ?? '').split(/\r?\n/)) {
    if (line.startsWith('diff --git ')) {
      const match = /^diff --git a\/(.+?) b\/(.+)$/.exec(line)
      if (match !== null) {
        current = { file: toPosix(match[2]), ranges: [], added: 0, removed: 0 }
        files.push(current)
      }
      continue
    }
    if (current === undefined) continue
    if (line.startsWith('new file mode')) {
      current.status = 'added'
      continue
    }
    if (line.startsWith('deleted file mode')) {
      current.status = 'deleted'
      continue
    }
    if (line.startsWith('rename to ')) {
      current.file = toPosix(line.slice('rename to '.length).trim())
      current.status = 'renamed'
      continue
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line)
    if (hunk !== null) {
      current.ranges.push({ start: Number(hunk[1]), count: hunk[2] === undefined ? 1 : Number(hunk[2]) })
      continue
    }
    if (line.startsWith('+') && !line.startsWith('+++')) current.added += 1
    else if (line.startsWith('-') && !line.startsWith('---')) current.removed += 1
  }
  return files
}

/** `git` with a sane buffer, never throws on a non-repo — returns undefined. */
function runGit(root, args) {
  return new Promise((resolvePromise) => {
    execFile(
      'git',
      args,
      { cwd: root, maxBuffer: 32 * 1024 * 1024, windowsHide: true, timeout: 20000 },
      (error, stdout) => resolvePromise(error ? undefined : stdout),
    )
  })
}

/** Does a symbol overlap one of the changed ranges (0-count hunk = insertion point)? */
function overlapsRanges(node, ranges) {
  const start = node.line
  const end = node.endLine === 0 ? node.line : node.endLine
  return ranges.some((range) => {
    if (range.count === 0) return range.start >= start && range.start <= end + 1
    const last = range.start + range.count - 1
    return start <= last && end >= range.start
  })
}

/** Collect callers of a set of nodes, breadth-first, honouring a depth cap. */
function callersOf(graph, nodes, depth) {
  const found = new Map()
  let frontier = nodes.map((node) => node.id)
  for (let level = 0; level < depth && frontier.length > 0; level += 1) {
    const next = []
    for (const id of frontier) {
      for (const caller of graph.callers(id)) {
        if (found.has(caller.id) || nodes.some((node) => node.id === caller.id)) continue
        found.set(caller.id, { node: caller, distance: level + 1 })
        next.push(caller.id)
      }
    }
    frontier = next
  }
  return [...found.values()].sort((left, right) => left.distance - right.distance)
}

/** Risk of a change: fan-in matters more than file size. */
function riskOf(changed, callers) {
  const fanIn = callers.filter((entry) => entry.distance === 1).length
  const exported = changed.filter((node) => node.props?.exported === true).length
  const entryPoints = changed.filter((node) => node.name === 'main' || node.name === 'handler' || node.name === 'run').length
  const score = fanIn * 2 + exported + entryPoints * 3
  return {
    level: score >= 12 ? 'high' : score >= 4 ? 'medium' : 'low',
    score,
    fanIn,
    exportedSymbols: exported,
    entryPoints,
  }
}

/**
 * A revision argument for git. `execFile` avoids a shell, but git still parses
 * the element as an option, so `--output=<path>` would write a file. Only a
 * plain ref/range shape is allowed.
 */
function safeGitRevision(value) {
  const text = String(value ?? 'HEAD').trim() || 'HEAD'
  if (!/^[A-Za-z0-9][A-Za-z0-9._~^/@{}=:+-]*$/.test(text)) throw new Error(`invalid git revision: ${text}`)
  return text
}

/**
 * Map a git diff against `base` onto the graph.
 * @returns {{ base: string, available: boolean, reason?: string, files, changed, callers, risk }}
 */
async function detectChanges(graph, options = {}) {
  const root = options.root
  const base = safeGitRevision(options.base)
  const depth = clampInt(options.callerDepth, 0, 5, 2)
  const scope = String(options.scope ?? 'all')
  if (root === undefined) return { base, available: false, reason: 'no repository root', files: [], changed: [], callers: [], risk: riskOf([], []) }

  const diffText = await runGit(root, ['diff', '--no-color', '--unified=0', base, '--'])
  if (diffText === undefined) {
    return { base, available: false, reason: 'git diff failed (not a repository, or an unknown revision)', files: [], changed: [], callers: [], risk: riskOf([], []) }
  }
  const files = parseUnifiedDiff(diffText)
  const changed = []
  for (const file of files) {
    if (file.ranges.length === 0) continue
    for (const node of graph.nodesInFile(file.file)) {
      if (node.label === 'File' || node.label === 'Folder') continue
      if (overlapsRanges(node, file.ranges)) changed.push({ ...node, ranges: file.ranges })
    }
  }
  const filtered = scope === 'tests'
    ? changed.filter((node) => looksLikeTest(node.file ?? ''))
    : scope === 'source'
      ? changed.filter((node) => !looksLikeTest(node.file ?? ''))
      : changed
  const callers = callersOf(graph, filtered, depth)
  return {
    base,
    available: true,
    files,
    changed: filtered,
    callers,
    risk: riskOf(filtered, callers),
  }
}

/**
 * Diff two graph snapshots by id.
 * @returns {{ nodes: {added, removed}, edges: {added, removed}, files: Array<{file, added, removed}> }}
 */
function compareGraphs(before, after) {
  const beforeNodes = before === undefined ? new Map() : before.nodes
  const afterNodes = after === undefined ? new Map() : after.nodes
  const beforeEdges = before === undefined ? new Map() : before.edges
  const afterEdges = after === undefined ? new Map() : after.edges
  const addedNodes = [...afterNodes.values()].filter((node) => !beforeNodes.has(node.id))
  const removedNodes = [...beforeNodes.values()].filter((node) => !afterNodes.has(node.id))
  // Symbols keep their id across edits (the id hashes project+label+qname), so a
  // moved or reshaped symbol is the only way a body-level change is visible.
  const changedNodes = []
  for (const node of afterNodes.values()) {
    const previous = beforeNodes.get(node.id)
    if (previous === undefined) continue
    const moved = previous.line !== node.line || previous.endLine !== node.endLine || previous.file !== node.file
    const reshaped = JSON.stringify(previous.props ?? {}) !== JSON.stringify(node.props ?? {})
    if (!moved && !reshaped) continue
    changedNodes.push({
      id: node.id,
      qname: node.qname,
      name: node.name,
      label: node.label,
      file: node.file,
      before: { line: previous.line, endLine: previous.endLine, file: previous.file, props: previous.props ?? {} },
      after: { line: node.line, endLine: node.endLine, file: node.file, props: node.props ?? {} },
    })
  }
  changedNodes.sort((left, right) => (left.qname < right.qname ? -1 : left.qname > right.qname ? 1 : 0))
  const addedEdges = [...afterEdges.values()].filter((edge) => !beforeEdges.has(edge.id))
  const removedEdges = [...beforeEdges.values()].filter((edge) => !afterEdges.has(edge.id))
  const perFile = new Map()
  const bump = (file, key) => {
    const entry = perFile.get(file) ?? { file, added: 0, removed: 0 }
    entry[key] += 1
    perFile.set(file, entry)
  }
  for (const node of addedNodes) bump(node.file || '(none)', 'added')
  for (const node of removedNodes) bump(node.file || '(none)', 'removed')
  for (const node of changedNodes) bump(node.file || '(none)', 'changed')
  return {
    nodes: { added: addedNodes, removed: removedNodes, changed: changedNodes },
    edges: { added: addedEdges, removed: removedEdges },
    files: [...perFile.values()].sort((left, right) => right.added + right.removed + right.changed - (left.added + left.removed + left.changed)),
  }
}

/** Record observed caller → callee pairs as trace-tagged CALLS edges. */
function ingestTracePairs(graph, run, pairs) {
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
    if (existing !== undefined) existing.props = { ...existing.props, count: (existing.props.count ?? 0) + count, run }
    else graph.addEdge(makeEdge({ type: 'CALLS', from: fromNode.id, to: toNode.id, props: { source: 'trace', run, count } }))
    recorded += 1
  }
  return { run, pairs: pairs.length, recorded, unresolved }
}
