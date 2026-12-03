// Loom client — one observable store over the host routes.

const POLL_MS = 1200

/** How many recently used roots the picker keeps. */
const RECENT_LIMIT = 6

/** Read the saved recent roots, dropping anything that is not a path. */
function savedRecentRoots() {
  const saved = pref('recentRoots', [])
  if (!Array.isArray(saved)) return []
  return saved.filter((entry) => typeof entry === 'string' && entry.trim() !== '').slice(0, RECENT_LIMIT)
}

function createStore() {
  let state = {
    loading: true,
    ready: false,
    status: null,
    selectedId: null,
    detail: null,
    graph: null,
    error: null,
    notice: null,
    busy: false,
    recentRoots: savedRecentRoots(),
  }
  let disposed = false
  let pollTimer = null
  const listeners = new Set()

  const emit = () => {
    for (const listener of [...listeners]) {
      try {
        listener(state)
      } catch (error) {
        console.error('[dsh-loom] listener failed', error)
      }
    }
  }
  const set = (patch) => {
    if (disposed) return state
    state = { ...state, ...patch }
    emit()
    return state
  }
  const stopPolling = () => {
    if (pollTimer !== null) clearTimeout(pollTimer)
    pollTimer = null
  }

  async function loadDetail(projectId) {
    const detail = await api(`/projects/${encodeURIComponent(projectId)}`)
    if (disposed) return
    set({ detail })
    if (detail.project !== undefined && detail.project.nodes > 0) {
      const payload = await api(`/projects/${encodeURIComponent(projectId)}/graph?limit=900`)
      if (disposed) return
      set({ graph: payload })
    }
    const run = detail.run
    if (run !== undefined && run !== null && run.phase !== 'done' && run.phase !== 'cancelled') schedulePoll(projectId)
  }

  function schedulePoll(projectId) {
    stopPolling()
    if (disposed) return
    pollTimer = setTimeout(async () => {
      pollTimer = null
      if (disposed) return
      try {
        const detail = await api(`/projects/${encodeURIComponent(projectId)}`)
        if (disposed) return
        set({ detail })
        const status = await api('/status')
        if (disposed) return
        set({ status })
        const run = detail.run
        if (run !== undefined && run !== null && run.phase !== 'done' && run.phase !== 'cancelled') {
          schedulePoll(projectId)
          return
        }
        if (detail.project !== undefined && detail.project.nodes > 0) {
          const payload = await api(`/projects/${encodeURIComponent(projectId)}/graph?limit=900`)
          if (disposed) return
          set({ graph: payload, notice: 'Index finished.' })
        }
      } catch (error) {
        if (!disposed) set({ error: error instanceof Error ? error.message : String(error) })
      }
    }, POLL_MS)
  }

  const store = {
    get state() {
      return state
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    dispose() {
      disposed = true
      stopPolling()
      listeners.clear()
    },
    dismissError() {
      set({ error: null })
    },
    dismissNotice() {
      set({ notice: null })
    },

    async boot() {
      set({ loading: true })
      try {
        const status = await api('/status')
        if (disposed) return
        const projects = Array.isArray(status.projects) ? status.projects : []
        set({ status, loading: false, ready: true })
        // Resume where the user was: the saved project when it still exists,
        // otherwise the newest indexed one.
        const saved = pref('selectedId', '')
        const chosen =
          (typeof saved === 'string' ? projects.find((project) => project.id === saved) : undefined) ??
          projects.find((project) => project.nodes > 0) ??
          projects[0]
        if (chosen !== undefined) await store.selectProject(chosen.id)
      } catch (error) {
        if (!disposed) set({ loading: false, ready: true, error: error instanceof Error ? error.message : String(error) })
      }
    },

    async refresh(options = {}) {
      try {
        const status = await api('/status')
        if (disposed) return status
        set({ status, error: options.keepError === true ? state.error : null })
        return status
      } catch (error) {
        if (!disposed) set({ error: error instanceof Error ? error.message : String(error) })
        return undefined
      }
    },

    async selectProject(projectId) {
      writePrefs({ selectedId: projectId })
      if (projectId === state.selectedId && state.detail !== null) return
      set({ selectedId: projectId, detail: null, graph: null })
      try {
        await loadDetail(projectId)
      } catch (error) {
        if (!disposed) set({ error: error instanceof Error ? error.message : String(error) })
      }
    },

    async startIndex(input, options = {}) {
      const inline = options.inline === true
      set({ busy: true, error: inline ? state.error : null })
      let started
      try {
        started = await api('/projects/index', {
          method: 'POST',
          body: { root: input.root, name: input.name || undefined },
        })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        set({ busy: false, loading: false, error: inline ? state.error : message })
        return { ok: false, error: message, code: error && typeof error.code === 'string' ? error.code : null }
      }
      set({ busy: false, loading: false })
      const projectId = started.project && started.project.id ? started.project.id : null
      if (projectId !== null) {
        set({ selectedId: projectId, notice: 'Indexing started.' })
        await loadDetail(projectId)
        schedulePoll(projectId)
      }
      await store.refresh({ keepError: false })
      return { ok: true, projectId }
    },

    async inspectRoot(root) {
      try {
        return await api('/projects/inspect', { method: 'POST', body: { root } })
      } catch (error) {
        return { root, indexable: false, code: 'inspect_failed', reason: error instanceof Error ? error.message : String(error), warnings: [], languages: [] }
      }
    },

    /** One directory listing for the picker; a failure is a listing with a reason. */
    async browse(path, query) {
      try {
        return await fetchDirectory(path, query)
      } catch (error) {
        return {
          path: typeof path === 'string' ? path : '',
          name: '',
          parent: null,
          entries: [],
          folders: 0,
          files: 0,
          skipped: 0,
          total: 0,
          truncated: false,
          roots: [],
          markers: [],
          code: error && typeof error.code === 'string' && error.code !== null ? error.code : 'list_failed',
          reason: error instanceof Error ? error.message : String(error),
        }
      }
    },

    /** Remember a root the user actually chose, newest first, without duplicates. */
    rememberRoot(root) {
      const value = String(root ?? '').trim()
      if (value === '') return state.recentRoots
      const next = [value, ...state.recentRoots.filter((entry) => entry !== value)].slice(0, RECENT_LIMIT)
      writePrefs({ recentRoots: next })
      set({ recentRoots: next })
      return next
    },

    forgetRoot(root) {
      const next = state.recentRoots.filter((entry) => entry !== root)
      writePrefs({ recentRoots: next })
      set({ recentRoots: next })
      return next
    },

    async reindexSelected() {
      const detail = state.detail
      if (detail === null || detail.project === undefined) return
      const result = await store.startIndex({ root: detail.project.root, name: detail.project.name })
      if (result.ok !== true) set({ error: result.error })
    },

    async removeProject(projectId) {
      try {
        await api(`/projects/${encodeURIComponent(projectId)}/delete`, { method: 'POST' })
        if (state.selectedId === projectId) set({ selectedId: null, detail: null, graph: null })
        await store.refresh()
      } catch (error) {
        set({ error: error instanceof Error ? error.message : String(error) })
      }
    },

    async saveSettings(patch) {
      try {
        const payload = await api('/settings', { method: 'POST', body: patch })
        set({ notice: 'Settings saved.' })
        await store.refresh({ keepError: true })
        return payload
      } catch (error) {
        set({ error: error instanceof Error ? error.message : String(error) })
        return undefined
      }
    },

    async loadGraph(params) {
      const detail = state.detail
      if (detail === null || detail.project === undefined) return
      try {
        const query = new URLSearchParams()
        if (params.limit) query.set('limit', String(params.limit))
        if (params.label) query.set('label', params.label)
        if (params.focus) query.set('focus', params.focus)
        const payload = await api(`/projects/${encodeURIComponent(detail.project.id)}/graph?${query.toString()}`)
        set({ graph: payload })
      } catch (error) {
        set({ error: error instanceof Error ? error.message : String(error) })
      }
    },
  }
  return store
}

function useStore(store) {
  const [, bump] = React.useState(0)
  React.useEffect(() => store.subscribe(() => bump((value) => value + 1)), [store])
  return store.state
}
