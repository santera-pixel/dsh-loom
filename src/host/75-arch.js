// Loom host half — architecture roll-up.
//
// Everything here is derived from the graph, never from a second walking pass:
// if the UI says "42% of the code is TypeScript" that number must be the same
// one the tools report.

const ARCH_CLUSTER_LIMIT = 12
const ARCH_HOTSPOT_LIMIT = 15
const ARCH_PACKAGE_LIMIT = 25

/** Language of a file node, from the walker's language map or the filename. */
function fileLanguage(node) {
  if (node.props !== undefined && typeof node.props.language === 'string') return node.props.language
  return languageOf(node.name ?? '')
}

/** Roughly how many symbols a node "publishes" — used to rank hotspots. */
function fanIn(graph, node) {
  return graph.incoming(node.id).filter((edge) => ['CALLS', 'CALL_REFERENCE', 'USAGE', 'IMPORTS', 'HTTP_CALLS', 'GRPC_CALLS'].includes(edge.type)).length
}

/** Package = the top-level folder of a file, or the root marker. */
function packageOf(file) {
  if (file === '') return '.'
  const slash = file.indexOf('/')
  return slash === -1 ? '.' : file.slice(0, slash)
}

/**
 * Communities at the directory/package boundary.
 *
 * The top-level folder is the unit a reader reasons about ("host", "client",
 * "docs"). Grouping there is stable across re-indexes: the same tree always
 * produces the same buckets, and members/files are sorted before slicing.
 */
function clusterGraph(graph) {
  const buckets = new Map()
  for (const node of graph.nodes.values()) {
    if (['Project', 'Folder', 'File', 'Package'].includes(node.label)) continue
    const file = String(node.file ?? '')
    if (file === '') continue
    const name = packageOf(file)
    const bucket = buckets.get(name) ?? { name, members: [], files: new Set() }
    bucket.members.push(node.qname)
    bucket.files.add(file)
    buckets.set(name, bucket)
  }
  return [...buckets.values()]
    .filter((bucket) => bucket.members.length > 1)
    .map((bucket) => ({
      name: bucket.name,
      members: [...bucket.members].sort(),
      files: [...bucket.files].sort(),
      size: bucket.members.length,
      fileCount: bucket.files.size,
    }))
    .sort((left, right) => right.size - left.size || (left.name < right.name ? -1 : 1))
    .slice(0, ARCH_CLUSTER_LIMIT)
}

/**
 * Summarise the architecture of an indexed repository.
 * @returns {{ languages: object[], packages: object[], routes: object[], hotspots: object[], clusters: object[], entryPoints: object[], counts: object }}
 */
function computeArchitecture(graph) {
  const all = [...graph.nodes.values()]
  const fileNodes = all.filter((node) => node.label === 'File')

  const languageCounts = new Map()
  for (const node of fileNodes) {
    const language = fileLanguage(node)
    languageCounts.set(language, (languageCounts.get(language) ?? 0) + 1)
  }
  const languages = [...languageCounts.entries()]
    .map(([language, count]) => ({ language, files: count, percent: fileNodes.length === 0 ? 0 : Math.round((count / fileNodes.length) * 1000) / 10 }))
    .sort((left, right) => right.files - left.files || (left.language < right.language ? -1 : 1))
    .slice(0, ARCH_PACKAGE_LIMIT)

  const packageCounts = new Map()
  for (const node of fileNodes) {
    const name = packageOf(node.file ?? '')
    packageCounts.set(name, (packageCounts.get(name) ?? 0) + 1)
  }
  const packages = [...packageCounts.entries()]
    .map(([name, count]) => ({ name, files: count }))
    .sort((left, right) => right.files - left.files || (left.name < right.name ? -1 : 1))
    .slice(0, ARCH_PACKAGE_LIMIT)

  const routes = all
    .filter((node) => node.label === 'Route')
    .slice(0, 100)
    .map((node) => ({ name: node.name, file: node.file, line: node.line, props: node.props ?? {} }))

  const hotspots = all
    .filter((node) => !['File', 'Folder', 'Project', 'Package'].includes(node.label))
    .map((node) => {
      const callers = fanIn(graph, node)
      const calls = graph.outgoing(node.id).filter((edge) => ['CALLS', 'CALL_REFERENCE', 'USAGE', 'HTTP_CALLS', 'GRPC_CALLS'].includes(edge.type)).length
      return { node, callers, calls, score: callers * 2 + calls }
    })
    .filter((entry) => entry.callers > 0 || entry.calls > 0)
    .sort((left, right) => right.score - left.score || right.callers - left.callers || (left.node.qname < right.node.qname ? -1 : 1))
    .slice(0, ARCH_HOTSPOT_LIMIT)
    .map((entry) => ({
      qname: entry.node.qname,
      name: entry.node.name,
      label: entry.node.label,
      file: entry.node.file,
      line: entry.node.line,
      callers: entry.callers,
      calls: entry.calls,
      score: entry.score,
      why: `${entry.callers} caller(s) ×2 + ${entry.calls} outgoing call(s)`,
    }))

  const clusters = clusterGraph(graph).map((cluster) => ({
    label: cluster.name === '.' ? '(root)' : cluster.name,
    size: cluster.size,
    files: cluster.files.slice(0, 8),
    fileCount: cluster.fileCount,
    members: cluster.members.slice(0, 6),
  }))

  // Entry points: public symbols nobody calls. They are what a reader starts at.
  const entryPoints = all
    .filter((node) => ['Function', 'Method', 'Class'].includes(node.label))
    .filter((node) => node.props?.exported === true)
    .filter((node) => fanIn(graph, node) === 0)
    .slice(0, 25)
    .map((node) => ({ qname: node.qname, name: node.name, label: node.label, file: node.file, line: node.line }))

  const counts = graph.stats()
  return {
    languages,
    packages,
    routes,
    hotspots,
    clusters,
    entryPoints,
    adr: { file: 'adr.json', sections: ['title', 'status', 'context', 'decision', 'consequences', 'alternatives'] },
    counts: { nodes: counts.nodes, edges: counts.edges, symbols: counts.symbols, files: counts.files, labels: counts.byLabel, edgesByType: counts.byType },
  }
}

/**
 * Coverage numbers shared by the tool, the HTTP route and the panel.
 *
 * `extra.skipped` / `extra.extractorErrors` come from the project record the
 * indexer wrote, which is what makes "why is this file missing" answerable.
 */
function graphCoverage(graph, extra = {}) {
  const files = [...graph.nodes.values()].filter((node) => node.label === 'File')
  const symbols = [...graph.nodes.values()].filter((node) => !['Project', 'Folder', 'File', 'Package'].includes(node.label))
  const withSymbols = files.filter((file) => graph.nodesInFile(file.file).some((node) => !['File', 'Folder'].includes(node.label)))
  const perFile = new Map()
  for (const symbol of symbols) {
    if (symbol.file === undefined || symbol.file === '') continue
    perFile.set(symbol.file, (perFile.get(symbol.file) ?? 0) + 1)
  }
  const thinFiles = files.map((file) => ({ file: file.file, count: perFile.get(file.file) ?? 0 })).filter((entry) => entry.count === 0).slice(0, 10).map((entry) => entry.file)
  const skipped = Array.isArray(extra.skipped) ? extra.skipped : []
  const extractorErrors = Array.isArray(extra.extractorErrors) ? extra.extractorErrors : []
  const skippedFiles = skipped.map((entry) => (typeof entry === 'string' ? { file: entry, reason: 'skipped' } : { file: String(entry.file ?? entry.path ?? ''), reason: String(entry.reason ?? entry.because ?? 'skipped') }))
  return {
    files: files.length,
    filesWithSymbols: withSymbols.length,
    filesWithoutSymbols: files.length - withSymbols.length,
    symbols: symbols.length,
    symbolsWithoutFile: symbols.filter((node) => node.file === undefined || node.file === '').length,
    symbolCoverage: files.length === 0 ? 0 : Math.round((withSymbols.length / files.length) * 1000) / 10,
    edgesPerFile: files.length === 0 ? 0 : Math.round((graph.edges.size / files.length) * 100) / 100,
    thinFiles,
    skipped: skippedFiles,
    skippedCount: skippedFiles.length,
    extractorErrors,
    extractorErrorCount: extractorErrors.length,
    perFile: files
      .map((file) => ({ file: file.file, symbols: perFile.get(file.file) ?? 0 }))
      .sort((left, right) => left.file < right.file ? -1 : left.file > right.file ? 1 : 0)
      .slice(0, 500)
      .map((entry) => ({ ...entry, status: entry.symbols > 0 ? 'indexed' : 'no-symbols' })),
  }
}

/**
 * Commit counts per file over the last `days`, for hotspot ranking.
 *
 * Optional on purpose: architecture must work on a tree that is not a git
 * repository, so an unavailable `git` simply means no churn terms.
 */
async function churnByFile(root, days = 90) {
  const counts = new Map()
  if (typeof runGit !== 'function') return counts
  const output = await runGit(root, ['log', `--since=${days}.days`, '--name-only', '--pretty=format:'])
  if (output === undefined) return counts
  for (const line of output.split(/\r?\n/)) {
    const file = line.trim()
    if (file === '') continue
    counts.set(file, (counts.get(file) ?? 0) + 1)
  }
  return counts
}

