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

/** Strongly connected components over call/import edges, via Tarjan. */
function clusterGraph(graph) {
  const nodeIds = [...graph.nodes.keys()]
  const index = new Map()
  const low = new Map()
  const onStack = new Set()
  const stack = []
  const components = []
  let counter = 0

  const visit = (id) => {
    index.set(id, counter)
    low.set(id, counter)
    counter += 1
    stack.push(id)
    onStack.add(id)
    const edges = [...graph.outgoing(id, ['CALLS', 'IMPORTS', 'CALL_REFERENCE']), ...graph.incoming(id, ['CALLS', 'IMPORTS', 'CALL_REFERENCE'])]
    for (const edge of edges) {
      const next = edge.from === id ? edge.to : edge.from
      if (!graph.getNode(next)) continue
      if (!index.has(next)) {
        visit(next)
        low.set(id, Math.min(low.get(id), low.get(next)))
      } else if (onStack.has(next)) {
        low.set(id, Math.min(low.get(id), index.get(next)))
      }
    }
    if (low.get(id) === index.get(id)) {
      const component = []
      while (stack.length > 0) {
        const member = stack.pop()
        onStack.delete(member)
        component.push(member)
        if (member === id) break
      }
      if (component.length > 1) components.push(component)
    }
  }

  for (const id of nodeIds) if (!index.has(id)) visit(id)
  return components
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
    .map((node) => ({ node, calls: fanIn(graph, node) }))
    .filter((entry) => entry.calls > 0)
    .sort((left, right) => right.calls - left.calls || (left.node.qname < right.node.qname ? -1 : 1))
    .slice(0, ARCH_HOTSPOT_LIMIT)
    .map((entry) => ({ qname: entry.node.qname, name: entry.node.name, label: entry.node.label, file: entry.node.file, line: entry.node.line, callers: entry.calls }))

  const clusters = clusterGraph(graph)
    .map((members) => {
      const nodes = members.map((id) => graph.getNode(id)).filter(Boolean)
      const files = [...new Set(nodes.map((node) => node.file))].filter(Boolean)
      return {
        size: nodes.length,
        files: files.slice(0, 8),
        fileCount: files.length,
        members: nodes.slice(0, 6).map((node) => node.qname),
        label: nodes.length === 0 ? '' : nodes[0].file ?? nodes[0].name,
      }
    })
    .sort((left, right) => right.size - left.size || (left.label < right.label ? -1 : 1))
    .slice(0, ARCH_CLUSTER_LIMIT)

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
    counts: { nodes: counts.nodes, edges: counts.edges, symbols: counts.symbols, files: counts.files, labels: counts.byLabel, edgesByType: counts.byType },
  }
}

/** Coverage numbers shared by the tool and the HTTP route. */
function graphCoverage(graph) {
  const files = [...graph.nodes.values()].filter((node) => node.label === 'File')
  const symbols = [...graph.nodes.values()].filter((node) => !['Project', 'Folder', 'File', 'Package'].includes(node.label))
  const withSymbols = files.filter((file) => graph.nodesInFile(file.file).some((node) => !['File', 'Folder'].includes(node.label)))
  const perFile = new Map()
  for (const symbol of symbols) {
    if (symbol.file === undefined || symbol.file === '') continue
    perFile.set(symbol.file, (perFile.get(symbol.file) ?? 0) + 1)
  }
  const thinFiles = files.map((file) => ({ file: file.file, count: perFile.get(file.file) ?? 0 })).filter((entry) => entry.count === 0).slice(0, 10).map((entry) => entry.file)
  return {
    files: files.length,
    filesWithSymbols: withSymbols.length,
    filesWithoutSymbols: files.length - withSymbols.length,
    symbols: symbols.length,
    symbolsWithoutFile: symbols.filter((node) => node.file === undefined || node.file === '').length,
    symbolCoverage: files.length === 0 ? 0 : Math.round((withSymbols.length / files.length) * 1000) / 10,
    edgesPerFile: files.length === 0 ? 0 : Math.round((graph.edges.size / files.length) * 100) / 100,
    thinFiles,
  }
}
