// Loom client — typed calls against the host routes.

const projectPath = (projectId, suffix) => `/projects/${encodeURIComponent(projectId)}${suffix}`

const fetchProject = (projectId) => api(projectPath(projectId, ''))
const fetchGraph = (projectId, params = {}) => {
  const query = new URLSearchParams()
  if (params.limit) query.set('limit', String(params.limit))
  if (params.label) query.set('label', params.label)
  if (params.focus) query.set('focus', params.focus)
  const suffix = query.toString() === '' ? '/graph' : `/graph?${query.toString()}`
  return api(projectPath(projectId, suffix))
}
const fetchSearch = (projectId, query, limit) =>
  api(projectPath(projectId, `/search?q=${encodeURIComponent(query)}&limit=${Number(limit) || 40}`))
// The route answers `{reference, snippet}`, where `snippet` holds the node, the
// file and the text. Unwrap it here so every caller reads one flat shape; a
// caller that got the envelope instead would render an empty body and look like
// a file with no source in it.
const fetchSnippet = async (projectId, reference, context) => {
  const answer = await api(projectPath(projectId, `/snippet?reference=${encodeURIComponent(reference)}&context=${Number(context) || 8}`))
  if (answer === null || typeof answer !== 'object') return answer
  const inner = answer.snippet
  if (inner === null || typeof inner !== 'object') return answer
  return { reference: answer.reference, ...inner }
}
const fetchOutline = (projectId, file) => api(projectPath(projectId, `/outline?file=${encodeURIComponent(file)}`))
const fetchTrace = (projectId, request) => {
  const query = new URLSearchParams({ from: request.from, mode: request.mode, direction: request.direction })
  if (request.to) query.set('to', request.to)
  if (request.depth) query.set('depth', request.depth)
  return api(projectPath(projectId, `/trace?${query.toString()}`))
}
const runQuery = (projectId, cypher, limit) =>
  api(projectPath(projectId, '/cypher'), { method: 'POST', body: { cypher, limit } })
const fetchAdr = (projectId) => api(projectPath(projectId, '/adr'))
const saveAdr = (projectId, sections, note) =>
  api(projectPath(projectId, '/adr'), { method: 'POST', body: { sections, note: note || '' } })
// The run label is optional: the host stamps `trace-<ms>` when it is absent, so
// an empty field must not be sent as an empty string.
const ingestTraces = (projectId, run, pairs) => {
  const body = { pairs }
  if (typeof run === 'string' && run.trim() !== '') body.run = run.trim()
  return api(projectPath(projectId, '/traces'), { method: 'POST', body })
}
const fetchCoverage = (projectId) => api(projectPath(projectId, '/coverage'))
const fetchArchitecture = (projectId) => api(projectPath(projectId, '/architecture'))
const fetchSettings = () => api('/settings')
const postSettings = (body) => api('/settings', { method: 'POST', body })
const cancelRun = (projectId) => api(projectPath(projectId, '/cancel'), { method: 'POST' })

/**
 * List the folders inside one directory, for the project picker.
 *
 * An empty path asks the host for its starting points (home, working folder,
 * drives) instead of a listing, which is what the picker shows before the user
 * has chosen anything.
 */
const fetchDirectory = (path, query) => {
  const params = new URLSearchParams()
  if (typeof path === 'string' && path !== '') params.set('path', path)
  if (typeof query === 'string' && query !== '') params.set('q', query)
  const suffix = params.toString() === '' ? '' : `?${params.toString()}`
  return api(`/fs/list${suffix}`)
}

function activeProjectId(state) {
  if (state === null || state === undefined) return ''
  if (state.detail !== null && state.detail !== undefined && state.detail.project !== undefined) return state.detail.project.id
  if (typeof state.selectedId === 'string' && state.selectedId !== '') return state.selectedId
  return ''
}

/** Run an async read and expose { data, error, loading }. */
function useAsync(work, deps) {
  const [state, setState] = React.useState({ data: undefined, error: undefined, loading: true })
  React.useEffect(() => {
    let cancelled = false
    setState((previous) => ({ ...previous, loading: true, error: undefined }))
    work()
      .then((data) => {
        if (!cancelled) setState({ data, error: undefined, loading: false })
      })
      .catch((error) => {
        if (!cancelled) setState({ data: undefined, error, loading: false })
      })
    return () => {
      cancelled = true
    }
  }, deps)
  return state
}
