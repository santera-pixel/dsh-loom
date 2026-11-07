// Loom host half — HTTP surface for the panel.
//
// The web server hands this a plain Node request/response pair under one prefix
// (`/dsh-loom`), so the handler is Node-style rather than Fetch: read the URL,
// strip the prefix, dispatch, write JSON. Everything here is read-only except
// the explicit POST routes (index, cancel, delete, settings).

/** Mount path; the client half uses the same constant. */
const ROUTE_PREFIX = '/dsh-loom'

/** Largest accepted request body (settings payloads are small). */
const BODY_LIMIT = 256 * 1024

/** Graphs kept in memory for fast polling, keyed by project id. */
const GRAPH_CACHE = new Map()

/** Send JSON with no-store caching. */
function sendJson(response, status, payload) {
  const body = JSON.stringify(payload)
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
  })
  response.end(body)
}

/** Send a structured error the client can show verbatim. */
function sendError(response, status, message, code) {
  sendJson(response, status, { error: message, code: code ?? 'error' })
}

/** Collect a JSON body under a byte ceiling. */
function readBody(request) {
  return new Promise((resolvePromise, rejectPromise) => {
    const chunks = []
    let total = 0
    request.on('data', (chunk) => {
      total += chunk.length
      if (total > BODY_LIMIT) {
        rejectPromise(new Error(`request body exceeds ${formatBytes(BODY_LIMIT)}`))
        request.destroy()
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8').trim()
      if (text === '') {
        resolvePromise({})
        return
      }
      try {
        resolvePromise(JSON.parse(text))
      } catch (error) {
        rejectPromise(new Error(`invalid JSON body: ${errorText(error)}`))
      }
    })
    request.on('error', rejectPromise)
  })
}

/** Load a project graph, reusing the cached copy while the project is unchanged. */
async function loadGraphCached(store, projectId) {
  const project = store.getProject(projectId)
  if (project === undefined) return undefined
  const signature = `${project.lastIndexedAt}:${project.nodes}:${project.edges}`
  const cached = GRAPH_CACHE.get(projectId)
  if (cached !== undefined && cached.signature === signature) return cached.graph
  const graph = await store.readGraph(projectId)
  if (graph === undefined) return undefined
  GRAPH_CACHE.set(projectId, { signature, graph })
  return graph
}

/** Drop one project's cache entry (after re-index or delete). */
function forgetGraph(projectId) {
  GRAPH_CACHE.delete(projectId)
}

/** HTTP handler for everything under ROUTE_PREFIX. */
function createLoomHandler(services) {
  const store = services.store

  return async function loomHandler(request, response) {
    const url = new URL(request.url || '/', 'http://127.0.0.1')
    const suffix = url.pathname.slice(ROUTE_PREFIX.length) || '/'
    const method = (request.method || 'GET').toUpperCase()
    const segments = suffix.split('/').filter((segment) => segment !== '')
    try {
      await store.load()

      if (suffix === '/' || suffix === '/health') {
        sendJson(response, 200, { ok: true, product: 'dsh-loom', version: productVersion() })
        return
      }

      if (method === 'GET' && suffix === '/status') {
        sendJson(response, 200, { ...store.status(), runs: store.listProjects().map((project) => getRun(project.id)).filter(Boolean) })
        return
      }

      if (method === 'GET' && suffix === '/projects') {
        sendJson(response, 200, { projects: store.listProjects(), recovery: store.registry.recovery })
        return
      }

      if (method === 'POST' && suffix === '/projects/index') {
        const body = await readBody(request)
        const started = await startIndex(store, body)
        forgetGraph(started.project.id)
        sendJson(response, 202, started)
        return
      }

      if (method === 'GET' && suffix === '/settings') {
        sendJson(response, 200, { settings: store.settings, defaults: DEFAULT_SETTINGS })
        return
      }

      if (method === 'POST' && suffix === '/settings') {
        const body = await readBody(request)
        const settings = await store.saveSettings(body)
        sendJson(response, 200, { settings })
        return
      }

      if (segments[0] === 'projects' && segments[1] !== undefined) {
        const projectId = decodeURIComponent(segments[1])
        const project = store.getProject(projectId)
        if (project === undefined) {
          sendError(response, 404, `unknown project: ${projectId}`, 'unknown_project')
          return
        }

        if (method === 'GET' && segments.length === 2) {
          const graph = await loadGraphCached(store, projectId)
          sendJson(response, 200, {
            project,
            run: getRun(projectId),
            stats: graph?.stats() ?? undefined,
            schema: graphSchemaSummary(),
          })
          return
        }

        if (method === 'POST' && segments[2] === 'cancel') {
          sendJson(response, 202, { run: cancelIndex(store, projectId) ?? getRun(projectId) })
          return
        }

        if (method === 'POST' && segments[2] === 'delete') {
          cancelIndex(store, projectId)
          await store.removeProject(projectId)
          forgetGraph(projectId)
          sendJson(response, 200, { deleted: projectId })
          return
        }

        if (method === 'GET' && segments[2] === 'graph') {
          const graph = await loadGraphCached(store, projectId)
          if (graph === undefined) {
            sendJson(response, 200, { nodes: [], edges: [], stats: undefined, truncated: false })
            return
          }
          const limit = clampInt(url.searchParams.get('limit'), 50, 20000, 2500)
          const label = url.searchParams.get('label') ?? ''
          const file = url.searchParams.get('file') ?? ''
          const focus = url.searchParams.get('focus') ?? ''
          const depth = clampInt(url.searchParams.get('depth'), 1, 4, 2)
          const payload = graphSlice(graph, { limit, label, file, focus, depth })
          sendJson(response, 200, payload)
          return
        }

        if (method === 'GET' && segments[2] === 'outline') {
          const file = url.searchParams.get('file') ?? ''
          const graph = await loadGraphCached(store, projectId)
          if (graph === undefined || file === '') {
            sendJson(response, 200, { file, symbols: [] })
            return
          }
          sendJson(response, 200, { file, symbols: graph.nodesInFile(file).map(publicNode) })
          return
        }

        if (method === 'GET' && segments[2] === 'search') {
          const query = (url.searchParams.get('q') ?? '').trim().toLowerCase()
          const limit = clampInt(url.searchParams.get('limit'), 1, 200, 40)
          const graph = await loadGraphCached(store, projectId)
          if (graph === undefined || query === '') {
            sendJson(response, 200, { query, results: [] })
            return
          }
          const results = []
          for (const node of graph.nodes.values()) {
            if (results.length >= limit) break
            if (node.name.toLowerCase().includes(query) || node.qname.toLowerCase().includes(query)) {
              results.push(publicNode(node))
            }
          }
          sendJson(response, 200, { query, results })
          return
        }
      }

      sendError(response, 404, `no route for ${method} ${suffix}`, 'not_found')
    } catch (error) {
      sendError(response, 400, errorText(error), 'bad_request')
    }
  }
}

/** Wire shape for a node (keeps the client decoupled from internals). */
function publicNode(node) {
  return {
    id: node.id,
    label: node.label,
    name: node.name,
    qname: node.qname,
    file: node.file,
    line: node.line,
    endLine: node.endLine,
    props: node.props,
  }
}

/** Wire shape for an edge. */
function publicEdge(edge) {
  return { id: edge.id, type: edge.type, from: edge.from, to: edge.to, line: edge.line }
}

/**
 * A bounded slice of the graph for rendering: either the whole (capped) graph,
 * one file, or a focus node's neighbourhood up to `depth`.
 */
function graphSlice(graph, options) {
  const limit = options.limit
  if (options.file !== '') {
    const nodes = graph.nodesInFile(options.file)
    const ids = new Set(nodes.map((node) => node.id))
    const edges = [...graph.edges.values()].filter((edge) => ids.has(edge.from) || ids.has(edge.to))
    return { nodes: nodes.map(publicNode), edges: edges.slice(0, limit * 4).map(publicEdge), truncated: false, scope: 'file' }
  }
  if (options.focus !== '') {
    const origin = graph.resolveNode(options.focus)
    if (origin !== undefined) {
      const seen = new Set([origin.id])
      let frontier = [origin.id]
      for (let level = 0; level < options.depth; level += 1) {
        const next = []
        for (const id of frontier) {
          for (const edge of graph.outgoing(id)) {
            if (!seen.has(edge.to)) {
              seen.add(edge.to)
              next.push(edge.to)
            }
          }
          for (const edge of graph.incoming(id)) {
            if (!seen.has(edge.from)) {
              seen.add(edge.from)
              next.push(edge.from)
            }
          }
        }
        frontier = next
        if (seen.size >= limit) break
      }
      const nodes = [...seen].slice(0, limit).map((id) => graph.getNode(id)).filter(Boolean)
      const ids = new Set(nodes.map((node) => node.id))
      const edges = [...graph.edges.values()].filter((edge) => ids.has(edge.from) && ids.has(edge.to))
      return { nodes: nodes.map(publicNode), edges: edges.slice(0, limit * 6).map(publicEdge), truncated: seen.size > limit, focus: origin.id, scope: 'neighbourhood' }
    }
  }
  let nodes = [...graph.nodes.values()]
  if (options.label !== '') nodes = nodes.filter((node) => node.label === options.label)
  const truncated = nodes.length > limit
  nodes = nodes.slice(0, limit)
  const ids = new Set(nodes.map((node) => node.id))
  const edges = [...graph.edges.values()].filter((edge) => ids.has(edge.from) && ids.has(edge.to))
  return { nodes: nodes.map(publicNode), edges: edges.slice(0, limit * 6).map(publicEdge), truncated, scope: 'graph' }
}
