// Loom client half — store.
//
// One plain observable object shared by every view: fetch status/projects from
// the host, track the selected project and its graph, and poll while an index
// run is in flight so the panel updates without a manual refresh.

/** Poll interval while a project is indexing. */
const INDEX_POLL_MS = 1200

function createStore() {
  let state = {
    loading: true,
    ready: false,
    status: null,
    selectedId: null,
    detail: null,
    graph: null,
    tab: 'overview',
    error: null,
    notice: null,
    busy: false,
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

  /** Run `work`, surfacing failures as state.error instead of throwing. */
  const guard = async (work, options = {}) => {
    try {
      set({ busy: options.busy === true, error: options.keepError === true ? state.error : null })
      return await work()
    } catch (error) {
      if (!disposed) set({ error: error instanceof Error ? error.message : String(error) })
      return undefined
    } finally {
      if (!disposed) set({ busy: false, loading: false })
    }
  }

  const store = {
    get state() {
      return state
    },

    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },

    setTab(tab) {
      set({ tab })
    },

    dismissError() {
      set({ error: null })
    },

    dismissNotice() {
      set({ notice: null })
    },

    /** Initial load: status, then the newest project when one exists. */
    async boot() {
      await store.refresh({ autoSelect: true })
    },

    /** Re-read status and, when a project is selected, its detail. */
    async refresh(options = {}) {
      await guard(async () => {
        const status = await api('/status')
        const projects = Array.isArray(status.projects) ? status.projects : []
        let selectedId = state.selectedId
        if (selectedId !== null && !projects.some((project) => project.id === selectedId)) {
          selectedId = null
        }
        if (selectedId === null && options.autoSelect === true && projects.length > 0) {
          selectedId = projects[0].id
        }
        set({ status, selectedId, ready: true })
        if (selectedId !== null) await loadDetail(selectedId)
      })
    },

    /** Select a project and load its detail + graph. */
    async selectProject(projectId) {
      if (projectId === state.selectedId && state.detail !== null) return
      set({ selectedId: projectId, detail: null, graph: null })
      await guard(() => loadDetail(projectId))
    },

    /**
     * Index a directory and follow the run.
     *
     * Returns { ok, projectId } or { ok: false, error, code } instead of
     * swallowing the failure into global state, so a form can keep itself open
     * and put the message next to the field that caused it.
     */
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
        const code = error !== null && error !== undefined && typeof error.code === 'string' ? error.code : null
        set({ busy: false, loading: false, error: inline ? state.error : message })
        return { ok: false, error: message, code }
      }
      set({ busy: false, loading: false })
      const projectId = started.project && started.project.id ? started.project.id : null
      if (projectId !== null) {
        set({ selectedId: projectId, tab: 'overview', notice: 'Indexing started.' })
        await loadDetail(projectId)
        schedulePoll(projectId)
      }
      await store.refresh({ keepError: false })
      return { ok: true, projectId }
    },

    /** Preview a folder without indexing it (GET /projects/inspect?root=…). */
    async inspectRoot(root) {
      try {
        return await api(`/projects/inspect?root=${encodeURIComponent(root)}`)
      } catch (error) {
        return {
          root,
          indexable: false,
          code: 'inspect_failed',
          reason: error instanceof Error ? error.message : String(error),
          warnings: [],
          languages: [],
        }
      }
    },

    /** Re-index the selected project with its stored root. */
    async reindexSelected() {
      const detail = state.detail
      if (detail === null || detail.project === undefined) return
      await store.startIndex({ root: detail.project.root, name: detail.project.name })
    },

    async cancelIndex() {
      const projectId = state.selectedId
      if (projectId === null) return
      await guard(async () => {
        await api(`/projects/${encodeURIComponent(projectId)}/cancel`, { method: 'POST' })
        await loadDetail(projectId)
      })
    },

    async removeProject(projectId) {
      const target = projectId ?? state.selectedId
      if (target === null) return
      const removed = await guard(async () => {
        await api(`/projects/${encodeURIComponent(target)}/delete`, { method: 'POST' })
        return true
      })
      if (removed !== true) return
      set({ selectedId: null, detail: null, graph: null, notice: 'Project removed.' })
      await store.refresh({ autoSelect: true })
    },

    async saveSettings(patch) {
      await guard(async () => {
        const response = await api('/settings', { method: 'POST', body: patch })
        set({ status: { ...(state.status || {}), settings: response.settings }, notice: 'Settings saved.' })
      }, { busy: true })
    },

    /** Reload the graph with optional filters (file scope, focus, label). */
    async loadGraph(params = {}) {
      const projectId = state.selectedId
      if (projectId === null) return
      const query = new URLSearchParams()
      for (const [key, value] of Object.entries(params)) {
        if (value !== undefined && value !== null && value !== '') query.set(key, String(value))
      }
      const suffix = query.toString() === '' ? '' : `?${query.toString()}`
      await guard(async () => {
        const payload = await api(`/projects/${encodeURIComponent(projectId)}/graph${suffix}`)
        set({ graph: { ...payload, params } })
      })
    },

    dispose() {
      disposed = true
      stopPolling()
      listeners.clear()
    },
  }

  async function loadDetail(projectId) {
    const detail = await api(`/projects/${encodeURIComponent(projectId)}`)
    if (disposed) return
    set({ detail })
    const indexed = detail.project !== undefined && detail.project.nodes > 0
    if (indexed) {
      const payload = await api(`/projects/${encodeURIComponent(projectId)}/graph?limit=600`)
      if (disposed) return
      set({ graph: { ...payload, params: { limit: 600 } } })
    }
    const running = detail.run !== undefined && detail.run !== null && detail.run.phase !== 'done'
    if (running) schedulePoll(projectId)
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
        // The user switched away while this poll was in flight: the run still
        // updates in the status list, but it must not replace the detail of the
        // project they are actually looking at.
        if (state.selectedId !== projectId) return
        set({ detail })
        const status = await api('/status')
        if (disposed) return
        set({ status })
        const run = detail.run
        const running = run !== undefined && run !== null && run.phase !== 'done' && run.phase !== 'cancelled'
        if (running) {
          schedulePoll(projectId)
          return
        }
        if (detail.project !== undefined && detail.project.nodes > 0) {
          const payload = await api(`/projects/${encodeURIComponent(projectId)}/graph?limit=600`)
          if (disposed) return
          set({ graph: { ...payload, params: { limit: 600 } }, notice: 'Index finished.' })
        }
      } catch (error) {
        if (!disposed) set({ error: error instanceof Error ? error.message : String(error) })
      }
    }, INDEX_POLL_MS)
  }

  return store
}
