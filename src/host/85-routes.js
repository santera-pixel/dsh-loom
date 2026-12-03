// Loom host half, HTTP surface for the panel.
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

/**
 * Does this look like a request from another site?
 *
 * The panel is a local UI, so every mutating request must come from it. Browsers
 * label a foreign page's request `Sec-Fetch-Site: cross-site`, which a page
 * cannot forge, and send an `Origin` that does not match the host. Non-browser
 * clients (curl, the suites) send neither header and are let through; a spoofed
 * mismatched Origin is still refused.
 */
function crossSiteRefused(request) {
  const site = typeof request.headers['sec-fetch-site'] === 'string' ? request.headers['sec-fetch-site'].toLowerCase() : ''
  if (site === 'cross-site') return true
  if (site === 'same-origin' || site === 'none') return false
  const origin = request.headers.origin
  if (origin === undefined || origin === '') return false
  if (origin === 'null') return true
  const host = request.headers.host
  if (typeof host !== 'string' || host === '') return true
  try {
    return new URL(origin).host !== host
  } catch {
    return true
  }
}

/** Map a rejected index request to a stable code the panel can branch on. */
function indexErrorCode(message) {
  if (message.includes('needs a repository root')) return 'empty_root'
  if (message.includes('must be an absolute path')) return 'relative_root'
  if (message.includes('does not exist')) return 'missing_root'
  if (message.includes('not a directory')) return 'not_a_directory'
  if (message.includes('store directory') || message.includes('Loom’s store')) return 'store_guard'
  if (message.includes('project id is not usable')) return 'invalid_project_id'
  return 'index_failed'
}

/**
 * Preview a typed root: what exists there, what Loom would index, and what it
 * refuses. Read-only, the panel calls this while the user types, so it must
 * answer for nonsense input too.
 */
async function describeRoot(store, root) {
  const report = await inspectRoot(root, store.settings)
  if (report.isDirectory !== true) return report
  // Compare the real folders, not the spellings: a junction or a UNC alias of
  // the store is still the store.
  const [realRoot, realHome] = await Promise.all([
    realpath(report.root).catch(() => report.root),
    realpath(store.home).catch(() => store.home),
  ])
  if (isInside(realHome, realRoot)) {
    report.indexable = false
    report.storeGuard = true
    report.code = 'store_guard'
    report.reason = 'that is Loom’s own store folder, not a project'
    return report
  }
  if (isInside(realRoot, realHome)) {
    report.indexable = false
    report.storeGuard = true
    report.code = 'store_guard'
    report.reason = 'that folder contains Loom’s store; index the project folder itself'
  }
  return report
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
      if (method !== 'GET' && method !== 'HEAD' && crossSiteRefused(request)) {
        sendError(response, 403, 'cross-site request refused', 'cross_site_refused')
        return
      }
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

      // Read-only preview, so GET is the natural verb; POST stays for callers
      // that already send a body.
      if ((method === 'GET' || method === 'POST') && suffix === '/projects/inspect') {
        const fromQuery = url.searchParams.get('root') ?? url.searchParams.get('path') ?? ''
        const body = method === 'POST' ? await readBody(request) : null
        const requested = method === 'POST' && body !== null && typeof body === 'object' ? body.root ?? body.path ?? '' : fromQuery
        sendJson(response, 200, await describeRoot(store, requested))
        return
      }

      // The picker's one read: the folders inside a directory. It is a GET
      // because it changes nothing, but it is still refused cross-site: a
      // foreign page must not be able to enumerate this machine's folders.
      if (method === 'GET' && suffix === '/fs/list') {
        if (crossSiteRefused(request)) {
          sendError(response, 403, 'cross-site request refused', 'cross_site_refused')
          return
        }
        const requested = url.searchParams.get('path') ?? url.searchParams.get('root') ?? ''
        const listing = await listDirectory(requested, {
          query: url.searchParams.get('q') ?? '',
          limit: url.searchParams.get('limit') ?? undefined,
          storeHome: store.home,
        })
        sendJson(response, 200, listing)
        return
      }

      if (method === 'POST' && suffix === '/projects/index') {
        const body = await readBody(request)
        const requestedId = body !== null && typeof body === 'object' && typeof body.projectId === 'string' ? body.projectId.trim() : ''
        if (requestedId !== '' && !isValidProjectId(requestedId)) {
          sendJson(response, 400, { error: `invalid projectId: ${requestedId}`, code: 'invalid_project_id', root: String(body?.root ?? '') })
          return
        }
        let started
        try {
          started = await startIndex(store, body)
        } catch (error) {
          const message = errorText(error)
          sendJson(response, 400, { error: message, code: indexErrorCode(message), root: String(body?.root ?? '') })
          return
        }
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
        let projectId = ''
        try {
          projectId = decodeURIComponent(segments[1])
        } catch {
          sendError(response, 400, 'malformed project id', 'invalid_project_id')
          return
        }
        if (!isValidProjectId(projectId)) {
          sendError(response, 404, `unknown project: ${projectId}`, 'unknown_project')
          return
        }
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
          const label = (url.searchParams.get('label') ?? '').trim()
          const limit = clampInt(url.searchParams.get('limit'), 1, 2000, 500)
          sendJson(response, 200, outlineFile(graph, file, { label: label === '' ? undefined : label, limit }))
          return
        }

        if (method === 'GET' && segments[2] === 'search') {
          const query = (url.searchParams.get('q') ?? '').trim()
          const limit = clampInt(url.searchParams.get('limit'), 1, 200, 40)
          const graph = await loadGraphCached(store, projectId)
          if (graph === undefined || query === '') {
            sendJson(response, 200, { query, results: [] })
            return
          }
          const found = searchGraph(graph, { query, limit, file: url.searchParams.get('file') ?? '' })
          sendJson(response, 200, { query, total: found.total, results: found.results.map((hit) => ({ ...publicNode(hit.node), score: hit.score, why: hit.why })) })
          return
        }

        const graphForRead = async () => await loadGraphCached(store, projectId)

        if (method === 'GET' && segments[2] === 'architecture') {
          const graph = await graphForRead()
          if (graph === undefined) {
            sendJson(response, 200, { architecture: undefined })
            return
          }
          sendJson(response, 200, { project: publicProject(project), architecture: computeArchitecture(graph) })
          return
        }

        if (method === 'GET' && segments[2] === 'coverage') {
          const graph = await graphForRead()
          if (graph === undefined) {
            sendJson(response, 200, { coverage: undefined })
            return
          }
          sendJson(response, 200, { coverage: graphCoverage(graph, { skipped: project.skipped, extractorErrors: project.extractorErrors }) })
          return
        }

        if (method === 'GET' && segments[2] === 'snippet') {
          const reference = (url.searchParams.get('reference') ?? '').trim()
          const context = clampInt(url.searchParams.get('context'), 0, 40, 6)
          const graph = await graphForRead()
          if (graph === undefined || reference === '') {
            sendJson(response, 200, { reference, snippet: undefined })
            return
          }
          const snippet = await getCodeSnippet(graph, project.root, reference, { context })
          sendJson(response, 200, { reference, snippet })
          return
        }

        if (method === 'GET' && segments[2] === 'code') {
          const pattern = (url.searchParams.get('pattern') ?? '').trim()
          const graph = await graphForRead()
          if (graph === undefined || pattern === '') {
            sendJson(response, 200, { pattern, matches: [], offset: 0, limit: 60, truncated: false, nextOffset: null })
            return
          }
          const found = await searchCode(graph, project.root, {
            pattern,
            regex: url.searchParams.get('regex') === '1',
            caseSensitive: url.searchParams.get('caseSensitive') === '1',
            glob: url.searchParams.get('glob') ?? '',
            contextLines: clampInt(url.searchParams.get('context'), 0, 10, 2),
            limit: clampInt(url.searchParams.get('limit'), 1, 500, 60),
            offset: clampInt(url.searchParams.get('offset'), 0, 100000, 0),
          })
          sendJson(response, 200, { pattern, ...found })
          return
        }

        if (method === 'GET' && segments[2] === 'trace') {
          const graph = await graphForRead()
          const from = (url.searchParams.get('from') ?? '').trim()
          if (graph === undefined || from === '') {
            sendJson(response, 200, { paths: [], error: 'from is required' })
            return
          }
          const to = (url.searchParams.get('to') ?? '').trim()
          sendJson(response, 200, tracePath(graph, from, to === '' ? undefined : to, {
            mode: url.searchParams.get('mode') ?? 'calls',
            direction: url.searchParams.get('direction') ?? 'out',
            depth: clampInt(url.searchParams.get('depth'), 1, 15, 6),
            limit: clampInt(url.searchParams.get('limit'), 1, 50, 10),
          }))
          return
        }

        if (method === 'POST' && segments[2] === 'cypher') {
          const body = await readBody(request)
          const graph = await graphForRead()
          if (graph === undefined) throw new Error('project has no graph yet')
          sendJson(response, 200, runCypher(graph, String(body.cypher ?? ''), { limit: clampInt(body.limit, 1, 5000, 500) }))
          return
        }

        if (method === 'GET' && segments[2] === 'adr') {
          sendJson(response, 200, { project: publicProject(project), adr: await readAdr(store, projectId), sections: ADR_SECTIONS })
          return
        }

        if (method === 'POST' && segments[2] === 'adr') {
          const body = await readBody(request)
          const sections = body.sections !== null && typeof body.sections === 'object' ? body.sections : {}
          const adr = body.mode === 'set_sections'
            ? await setAdrSections(store, projectId, sections, String(body.note ?? ''))
            : await writeAdr(store, projectId, { sections, note: String(body.note ?? '') })
          sendJson(response, 200, { adr })
          return
        }

        if (method === 'POST' && segments[2] === 'traces') {
          const body = await readBody(request)
          const graph = await graphForRead()
          if (graph === undefined) throw new Error('project has no graph yet')
          const result = ingestTracePairs(graph, String(body.run ?? `trace-${nowMs()}`), Array.isArray(body.pairs) ? body.pairs : [])
          if (result.recorded > 0) {
            graph.updatedAt = isoOf(nowMs())
            await store.writeGraph(projectId, graph)
            await store.patchProject(projectId, { nodes: graph.nodes.size, edges: graph.edges.size })
            forgetGraph(projectId)
          }
          sendJson(response, 200, result)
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

/** Wire shape for a project entry. */
function publicProject(project) {
  return {
    id: project.id,
    name: project.name,
    root: project.root,
    status: project.status,
    nodes: project.nodes,
    edges: project.edges,
    files: project.files,
    symbols: project.symbols,
    languages: project.languages,
    lastIndexedAt: project.lastIndexedAt,
    error: project.error,
    durationMs: project.durationMs,
    truncated: project.truncated === true,
    warnings: Array.isArray(project.warnings) ? project.warnings : [],
    skipped: Array.isArray(project.skipped) ? project.skipped.slice(0, 50) : [],
    extractorErrors: Array.isArray(project.extractorErrors) ? project.extractorErrors.slice(0, 20) : [],
  }
}
