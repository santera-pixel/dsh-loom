// Loom host half — the graph model.
//
// A project graph is a flat node list plus a flat edge list, with the indexes
// every query needs built once on load:
//
//   nodes: Map<id, node>            node = { id, label, name, qname, file, line, endLine, parent, props }
//   edges: Map<id, edge>           edge = { id, type, from, to, line, props }
//   byQName: Map<qname, id>        qualified names are the stable public handle
//   byFile: Map<file, id[]>        outline + file-scoped queries
//   byName: Map<lower(name), id[]> search graph
//   out/in: Map<id, edge[]        trace, blast radius, architecture
//
// Ids are content-derived (project + label + qname, or type + endpoints), so a
// re-index produces the same ids for unchanged symbols and the UI can keep its
// selection across rebuilds.

/** Serialized graph format revision. Bump when the shape changes. */
const GRAPH_VERSION = 1

/** The 28 node labels mirrored from the reference product's schema. */
const NODE_LABELS = Object.freeze([
  'Project', 'Package', 'Folder', 'File', 'Module', 'Section',
  'Class', 'Struct', 'Interface', 'Trait', 'Enum', 'Type',
  'Function', 'Method', 'Field', 'Variable', 'Constant', 'Macro', 'Decorator',
  'Route', 'Channel', 'Table', 'Process', 'EnvVar',
  'Resource', 'Chart', 'Image', 'Branch',
])

/** Every edge type the extractors may emit. */
const EDGE_TYPES = Object.freeze([
  'CONTAINS_FOLDER', 'CONTAINS_FILE', 'DEFINES', 'DEFINES_METHOD',
  'IMPORTS', 'CALLS', 'CALL_REFERENCE', 'USAGE',
  'INHERITS', 'IMPLEMENTS', 'OVERRIDE', 'DECORATES',
  'RAISES', 'THROWS', 'WRITES', 'DATA_FLOWS',
  'HTTP_CALLS', 'GRPC_CALLS', 'ASYNC_CALLS', 'EMITS', 'LISTENS_ON',
  'HANDLES', 'SPAWNS', 'CONFIGURES', 'INFRA_MAPS', 'CONNECTS_TO', 'DEPLOYS',
  'DEPENDS_ON', 'REFERENCES_FILE', 'MENTIONS', 'TESTS', 'TESTS_FILE',
  'SIMILAR_TO', 'SEMANTICALLY_RELATED', 'FILE_CHANGES_WITH', 'HAS_BRANCH',
])

/** Edge types that always point back at the definition (for reverse queries). */
const DEFINING_EDGES = Object.freeze(['DEFINES', 'DEFINES_METHOD', 'CONTAINS_FILE', 'CONTAINS_FOLDER'])

/** Build a qualified name: <project>.<path parts>.<scope…>.<name>. */
function qualifiedNameOf(projectId, file, scope, name) {
  const parts = [projectId]
  const cleanFile = normalizeRel(file).replace(/\.[^./]+$/, '')
  for (const segment of cleanFile.split('/')) {
    if (segment !== '' && segment !== '.') parts.push(segment.replace(/\./g, '_'))
  }
  for (const segment of scope ?? []) {
    if (typeof segment === 'string' && segment !== '') parts.push(segment.replace(/\./g, '_'))
  }
  if (typeof name === 'string' && name !== '') parts.push(name.replace(/\./g, '_'))
  return parts.join('.')
}

/** Construct a node with the exact key set the store persists. */
function makeNode(input) {
  const label = NODE_LABELS.includes(input.label) ? input.label : 'Variable'
  const qname = String(input.qname ?? '')
  // A node's identity is derived when the caller does not supply one: the
  // project id is the first qualified-name segment, so `makeNode` stays usable
  // without holding a project handle.
  const project = qname.includes('.') ? qname.slice(0, qname.indexOf('.')) : qname
  const id = String(input.id ?? (qname === '' ? '' : nodeIdOf(project, label, qname)))
  return {
    id,
    label,
    name: String(input.name ?? ''),
    qname,
    file: normalizeRel(input.file ?? ''),
    line: clampInt(input.line, 0, Number.MAX_SAFE_INTEGER, 0),
    endLine: clampInt(input.endLine, 0, Number.MAX_SAFE_INTEGER, 0),
    parent: input.parent ?? '',
    props: input.props && typeof input.props === 'object' ? input.props : {},
  }
}

/** Construct an edge; `line` is the call/import site when known. */
function makeEdge(input) {
  const type = EDGE_TYPES.includes(input.type) ? input.type : 'REFERENCES_FILE'
  return {
    id: edgeIdOf(type, input.from, input.to),
    type,
    from: input.from,
    to: input.to,
    line: clampInt(input.line, 0, Number.MAX_SAFE_INTEGER, 0),
    props: input.props && typeof input.props === 'object' ? input.props : {},
  }
}

/** One project's graph, with the indexes the query layer expects. */
class LoomGraph {
  constructor(project) {
    this.project = project
    this.nodes = new Map()
    this.edges = new Map()
    this.byQName = new Map()
    this.byFile = new Map()
    this.byName = new Map()
    this.out = new Map()
    this.in = new Map()
    this.createdAt = nowMs()
    this.updatedAt = this.createdAt
  }

  /** Add (or merge into) a node. Returns the stored node. */
  addNode(input) {
    const node = makeNode(input)
    // An id is the caller's contract (nodeIdOf); storing an id-less node would
    // put an `undefined` key in the maps and silently corrupt every index.
    if (typeof node.id !== 'string' || node.id === '') return undefined
    if (node.qname !== '') {
      const existingId = this.byQName.get(node.qname)
      if (existingId !== undefined) {
        const existing = this.nodes.get(existingId)
        if (existing !== undefined) {
          existing.props = { ...node.props, ...existing.props }
          if (existing.endLine === 0 && node.endLine > 0) existing.endLine = node.endLine
          return existing
        }
      }
      this.byQName.set(node.qname, node.id)
    }
    if (this.nodes.has(node.id)) return this.nodes.get(node.id)
    this.nodes.set(node.id, node)
    if (node.file !== '') {
      const ids = this.byFile.get(node.file)
      if (ids === undefined) this.byFile.set(node.file, [node.id])
      else if (!ids.includes(node.id)) ids.push(node.id)
    }
    const key = node.name.toLowerCase()
    if (key !== '') {
      const ids = this.byName.get(key)
      if (ids === undefined) this.byName.set(key, [node.id])
      else if (!ids.includes(node.id)) ids.push(node.id)
    }
    this.updatedAt = nowMs()
    return node
  }

  /** Add (or fold) an edge; endpoints must already exist. */
  addEdge(input) {
    if (!this.nodes.has(input.from) || !this.nodes.has(input.to)) return undefined
    if (input.from === input.to && input.type !== 'SIMILAR_TO') return undefined
    const edge = makeEdge(input)
    if (this.edges.has(edge.id)) {
      const existing = this.edges.get(edge.id)
      if (existing.line === 0 && edge.line > 0) existing.line = edge.line
      return existing
    }
    this.edges.set(edge.id, edge)
    const outList = this.out.get(edge.from)
    if (outList === undefined) this.out.set(edge.from, [edge])
    else outList.push(edge)
    const inList = this.in.get(edge.to)
    if (inList === undefined) this.in.set(edge.to, [edge])
    else inList.push(edge)
    this.updatedAt = nowMs()
    return edge
  }

  getNode(id) {
    return this.nodes.get(id)
  }

  /** Resolve a qualified name (exact), a bare name (unique), or a file + name pair. */
  resolveNode(name) {
    const value = String(name ?? '').trim()
    if (value === '') return undefined
    const exact = this.byQName.get(value)
    if (exact !== undefined) return this.nodes.get(exact)
    const byId = this.nodes.get(value)
    if (byId !== undefined) return byId
    const candidates = this.byName.get(value.toLowerCase())
    if (candidates !== undefined && candidates.length === 1) return this.nodes.get(candidates[0])
    return undefined
  }

  /** All nodes whose name matches exactly (case-insensitive), for ambiguity reports. */
  nodesNamed(name) {
    const ids = this.byName.get(String(name ?? '').toLowerCase()) ?? []
    return ids.map((id) => this.nodes.get(id)).filter(Boolean)
  }

  /** Nodes defined in one relative file, in source order. */
  nodesInFile(file) {
    const ids = this.byFile.get(normalizeRel(file)) ?? []
    return ids
      .map((id) => this.nodes.get(id))
      .filter(Boolean)
      .sort((left, right) => left.line - right.line || left.name.localeCompare(right.name))
  }

  /** Distinct files that carry at least one node. */
  files() {
    return [...this.byFile.keys()].sort()
  }

  /** Outgoing edges, optionally filtered by type. */
  outgoing(nodeId, types) {
    const list = this.out.get(nodeId) ?? []
    if (types === undefined) return list
    const wanted = new Set(Array.isArray(types) ? types : [types])
    return list.filter((edge) => wanted.has(edge.type))
  }

  /** Incoming edges, optionally filtered by type. */
  incoming(nodeId, types) {
    const list = this.in.get(nodeId) ?? []
    if (types === undefined) return list
    const wanted = new Set(Array.isArray(types) ? types : [types])
    return list.filter((edge) => wanted.has(edge.type))
  }

  /**
   * Nodes directly reachable from `nodeId`. `direction` is 'out' (default),
   * 'in', or 'both' — the panel's focus view needs the undirected version.
   */
  neighbours(nodeId, types, direction = 'out') {
    if (direction === 'in') {
      return this.incoming(nodeId, types)
        .map((edge) => this.nodes.get(edge.from))
        .filter(Boolean)
    }
    if (direction !== 'both') {
      return this.outgoing(nodeId, types)
        // A SIMILAR_TO self edge is legal in the model but is not a neighbour.
        .filter((edge) => edge.to !== nodeId)
        .map((edge) => this.nodes.get(edge.to))
        .filter(Boolean)
    }
    const seen = new Set()
    const nodes = []
    for (const edge of [...this.outgoing(nodeId, types), ...this.incoming(nodeId, types)]) {
      const otherId = edge.from === nodeId ? edge.to : edge.from
      if (otherId === nodeId || seen.has(otherId)) continue
      seen.add(otherId)
      const node = this.nodes.get(otherId)
      if (node !== undefined) nodes.push(node)
    }
    return nodes
  }

  /** Callers of a symbol (CALLS + CALL_REFERENCE + USAGE). */
  callers(nodeId, includeUsage = true) {
    const types = includeUsage ? ['CALLS', 'CALL_REFERENCE', 'USAGE'] : ['CALLS', 'CALL_REFERENCE']
    return this.incoming(nodeId, types)
      .map((edge) => this.nodes.get(edge.from))
      .filter(Boolean)
  }

  /** Callees of a symbol. */
  callees(nodeId) {
    return this.outgoing(nodeId, ['CALLS', 'CALL_REFERENCE'])
      .map((edge) => this.nodes.get(edge.to))
      .filter(Boolean)
  }

  /** Whole-graph counters for the panel and the tool output. */
  stats() {
    const labels = new Map()
    const types = new Map()
    const perFile = new Map()
    for (const node of this.nodes.values()) {
      if (node.label === 'File' || node.label === 'Folder' || node.label === 'Project') continue
      labels.set(node.label, (labels.get(node.label) ?? 0) + 1)
      perFile.set(node.file, (perFile.get(node.file) ?? 0) + 1)
    }
    for (const edge of this.edges.values()) {
      types.set(edge.type, (types.get(edge.type) ?? 0) + 1)
    }
    const byLabel = Object.fromEntries([...labels.entries()].sort((a, b) => b[1] - a[1]))
    const byType = Object.fromEntries([...types.entries()].sort((a, b) => b[1] - a[1]))
    const topFiles = [...perFile.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 10)
      .map(([file, count]) => ({ file, count }))
    return {
      nodes: this.nodes.size,
      edges: this.edges.size,
      symbols: Object.values(byLabel).reduce((sum, count) => sum + count, 0),
      files: this.byFile.size,
      byLabel,
      byType,
      topFiles,
      updatedAt: this.updatedAt,
    }
  }

  /** Plain JSON for the store. Arrays, not maps. */
  toJSON() {
    return {
      version: GRAPH_VERSION,
      project: this.project,
      createdAt: this.createdAt,
      updatedAt: this.updatedAt,
      nodes: [...this.nodes.values()],
      edges: [...this.edges.values()],
    }
  }

  /** Rebuild a graph from persisted JSON; tolerates unknown fields. */
  static fromJSON(data) {
    if (data === null || typeof data !== 'object') throw new Error('graph payload is not an object')
    if (Array.isArray(data.nodes) === false) throw new Error('graph payload has no nodes array')
    const graph = new LoomGraph(data.project ?? {})
    graph.createdAt = typeof data.createdAt === 'number' ? data.createdAt : nowMs()
    const persistedUpdatedAt = typeof data.updatedAt === 'number' ? data.updatedAt : graph.createdAt
    graph.updatedAt = persistedUpdatedAt
    for (const node of data.nodes) {
      if (node === null || typeof node !== 'object' || typeof node.id !== 'string') continue
      graph.addNode(node)
    }
    for (const edge of Array.isArray(data.edges) ? data.edges : []) {
      if (edge === null || typeof edge !== 'object') continue
      if (typeof edge.from !== 'string' || typeof edge.to !== 'string') continue
      graph.addEdge(edge)
    }
    // Loading is not an update: addNode/addEdge stamp `updatedAt`, so restore the
    // persisted value or every read would make the graph look freshly written.
    graph.updatedAt = persistedUpdatedAt
    return graph
  }
}

/** The schema payload served by get_graph_schema and the Schema tab. */
function graphSchemaSummary() {
  return {
    version: GRAPH_VERSION,
    labels: NODE_LABELS,
    edgeTypes: EDGE_TYPES,
    properties: {
      node: ['id', 'label', 'name', 'qname', 'file', 'line', 'endLine', 'parent', 'props'],
      edge: ['id', 'type', 'from', 'to', 'line', 'props'],
    },
    qualifiedName: '<project>.<path parts>.<scope…>.<name>',
  }
}

/**
 * Hard-enforce the node cap at the graph boundary.
 *
 * The walk stops early at maxFiles, but one generated file can still push the
 * node count past maxNodes. Keeping the first N nodes in walk order and the
 * edges between survivors is deterministic and leaves no dangling edge.
 */
function capGraphNodes(graph, maxNodes) {
  const cap = Math.trunc(Number(maxNodes))
  if (!Number.isFinite(cap) || cap <= 0 || graph.nodes.size <= cap) {
    return { graph, droppedNodes: 0, droppedEdges: 0 }
  }
  const kept = new Set()
  for (const id of graph.nodes.keys()) {
    if (kept.size >= cap) break
    kept.add(id)
  }
  const capped = LoomGraph.fromJSON({
    project: graph.project,
    createdAt: graph.createdAt,
    updatedAt: graph.updatedAt,
    nodes: [...kept].map((id) => graph.getNode(id)).filter((node) => node !== undefined),
    edges: [...graph.edges.values()].filter((edge) => kept.has(edge.from) && kept.has(edge.to)),
  })
  return { graph: capped, droppedNodes: graph.nodes.size - capped.nodes.size, droppedEdges: graph.edges.size - capped.edges.size }
}
