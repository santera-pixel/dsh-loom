// Thin client-side wrappers over the host routes. Views stay declarative and
// the store stays the single owner of "which project is selected".

function activeProjectId(state) {
  if (state.selectedId) return state.selectedId
  const projects = state.status && Array.isArray(state.status.projects) ? state.status.projects : []
  return projects.length > 0 ? projects[0].id : ''
}

async function fetchArchitecture(projectId) {
  return api(`/projects/${encodeURIComponent(projectId)}/architecture`)
}

async function fetchCoverage(projectId) {
  return api(`/projects/${encodeURIComponent(projectId)}/coverage`)
}

async function fetchAdr(projectId) {
  return api(`/projects/${encodeURIComponent(projectId)}/adr`)
}

async function saveAdr(projectId, sections, note) {
  return api(`/projects/${encodeURIComponent(projectId)}/adr`, { method: 'POST', body: { sections, note } })
}

async function runQuery(projectId, cypher, limit) {
  return api(`/projects/${encodeURIComponent(projectId)}/cypher`, { method: 'POST', body: { cypher, limit } })
}

async function fetchTrace(projectId, params) {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && String(value) !== '') query.set(key, String(value))
  }
  return api(`/projects/${encodeURIComponent(projectId)}/trace?${query.toString()}`)
}

async function fetchSnippet(projectId, reference, context = 8) {
  const query = new URLSearchParams({ reference, context: String(context) })
  return api(`/projects/${encodeURIComponent(projectId)}/snippet?${query.toString()}`)
}

async function fetchSearch(projectId, text, limit = 40) {
  const query = new URLSearchParams({ q: text, limit: String(limit) })
  return api(`/projects/${encodeURIComponent(projectId)}/search?${query.toString()}`)
}

async function fetchOutline(projectId, file) {
  const query = new URLSearchParams({ file })
  return api(`/projects/${encodeURIComponent(projectId)}/outline?${query.toString()}`)
}

async function fetchCode(projectId, pattern, options = {}) {
  const query = new URLSearchParams({ pattern, limit: String(options.limit ?? 60), context: String(options.context ?? 2) })
  if (options.regex) query.set('regex', '1')
  if (options.caseSensitive) query.set('caseSensitive', '1')
  if (options.glob) query.set('glob', options.glob)
  return api(`/projects/${encodeURIComponent(projectId)}/code?${query.toString()}`)
}

/** Run an async loader and expose {data, error, loading} without a store round-trip. */
function useAsync(loader, deps) {
  const [state, setState] = React.useState({ data: undefined, error: undefined, loading: true })
  React.useEffect(() => {
    let cancelled = false
    setState((previous) => ({ ...previous, loading: true, error: undefined }))
    Promise.resolve()
      .then(loader)
      .then((data) => {
        if (!cancelled) setState({ data, error: undefined, loading: false })
      })
      .catch((error) => {
        if (!cancelled) setState({ data: undefined, error, loading: false })
      })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  return state
}

/** A project id or a "select a project" hint. */
function ProjectGate({ state, children }) {
  const projectId = activeProjectId(state)
  if (projectId === '') {
    return h(Empty, { icon: 'loom', title: 'No project yet', hint: 'Index a repository in Overview first.' })
  }
  return children(projectId)
}
