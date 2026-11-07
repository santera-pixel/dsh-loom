// Loom client half - App shell: header, tabs, body, footer.
//
// Each tab is a pure view over the shared store snapshot, so a new tab is one
// entry in TABS plus a component; nothing else in the shell changes.

const TABS = [
  { id: 'overview', label: 'Overview', icon: 'layers' },
  { id: 'search', label: 'Search', icon: 'search' },
  { id: 'outline', label: 'Outline', icon: 'tree' },
  { id: 'trace', label: 'Trace', icon: 'route' },
  { id: 'architecture', label: 'Architecture', icon: 'graph' },
  { id: 'graph', label: 'Graph', icon: 'graph' },
  { id: 'schema', label: 'Schema', icon: 'book' },
  { id: 'adr', label: 'ADR', icon: 'book' },
  { id: 'settings', label: 'Settings', icon: 'settings' },
]

function ErrorBanner({ message, onDismiss, onRetry }) {
  return h('div', { className: 'dsh-loom-error', role: 'alert' },
    h('div', null, message),
    h('div', { className: 'dsh-loom-row' },
      onRetry ? h(Button, { icon: 'refresh', onClick: onRetry }, 'Retry') : null,
      h(Button, { icon: 'close', onClick: onDismiss }, 'Dismiss'),
    ),
  )
}

function NoticeBanner({ message, onDismiss }) {
  return h('div', { className: 'dsh-loom-row' },
    h(Icon, { name: 'check', size: 14 }),
    h('span', { style: { flex: '1 1 auto' } }, message),
    h(Button, { icon: 'close', onClick: onDismiss }, 'Hide'),
  )
}

/** Header row: mark, title, version, global refresh. */
function AppHeader({ state, store }) {
  const version = state.status !== null && state.status.version ? state.status.version : ''
  return h('header', { className: 'dsh-loom-header' },
    h('span', { className: 'dsh-loom-title' }, h(Icon, { name: 'loom', size: 17 }), 'Loom'),
    version !== '' ? h(Badge, { tone: 'idle' }, `v${version}`) : null,
    h('span', { className: 'dsh-loom-spacer' }),
    state.busy ? h(Spinner) : null,
    h(Button, { icon: 'refresh', onClick: () => store.refresh(), disabled: state.busy, title: 'Reload status' }, 'Refresh'),
  )
}

/** Tab strip. */
function TabBar({ state, store }) {
  return h('nav', { className: 'dsh-loom-tabs', role: 'tablist' },
    TABS.map((tab) =>
      h('button', {
        key: tab.id,
        type: 'button',
        role: 'tab',
        'aria-selected': state.tab === tab.id ? 'true' : 'false',
        className: cx('dsh-loom-tab', state.tab === tab.id && 'is-active'),
        onClick: () => store.setTab(tab.id),
      }, h(Icon, { name: tab.icon, size: 14 }), tab.label),
    ),
  )
}

/** Footer: store home, active project, and graph totals. */
function AppFooter({ state }) {
  const status = state.status
  const projects = status !== null && Array.isArray(status.projects) ? status.projects : []
  const detail = state.detail
  const nodes = detail !== null && detail.project !== undefined ? detail.project.nodes : projects.reduce((sum, project) => sum + (project.nodes || 0), 0)
  const edges = detail !== null && detail.project !== undefined ? detail.project.edges : projects.reduce((sum, project) => sum + (project.edges || 0), 0)
  return h('footer', { className: 'dsh-loom-footer' },
    h(Icon, { name: 'folder', size: 13 }),
    h('span', { title: status !== null && status.home ? status.home : '' }, status !== null && status.home ? status.home : 'store not loaded'),
    h('span', { className: 'dsh-loom-sep' }),
    h('span', null, `${count(nodes)} nodes`),
    h('span', { className: 'dsh-loom-sep' }),
    h('span', null, `${count(edges)} edges`),
    h('span', { className: 'dsh-loom-spacer' }),
    h('span', null, `${projects.length} project${projects.length === 1 ? '' : 's'}`),
  )
}

/** The outline tab is the file-outline section on its own. */
function OutlineView({ state }) {
  const projectId = activeProjectId(state)
  if (projectId === '') {
    return h('div', { className: 'dsh-loom-body' },
      h(PageHead, { eyebrow: 'Structure', title: 'Outline', meta: 'Symbols in one file, in source order' }),
      h(StateBlock, { icon: 'tree', title: 'No project yet', hint: 'Index a repository in Overview first.' }),
    )
  }
  return h('div', { className: 'dsh-loom-body' },
    h(PageHead, { eyebrow: 'Structure', title: 'Outline', meta: 'Symbols in one file, in source order' }),
    h(OutlineSection, { projectId }),
  )
}

function viewFor(state, store) {
  switch (state.tab) {
    case 'search': return h(SearchView, { store, state })
    case 'outline': return h(OutlineView, { state })
    case 'trace': return h(TraceView, { store, state })
    case 'architecture': return h(ArchitectureView, { store, state })
    case 'graph': return h(GraphView, { store, state })
    case 'schema': return h(SchemaView, { store, state })
    case 'adr': return h(AdrView, { store, state })
    case 'settings': return h(SettingsView, { store, state })
    default: return h(OverviewView, { store, state })
  }
}

/** Mounted panel body. */
function App({ store }) {
  const state = useStore(store)
  // Load once per mount; the store itself is owned by the plugin lifecycle.
  React.useEffect(() => {
    void store.boot()
  }, [store])

  const loading = state.loading && !state.ready
  return h('div', { className: 'dsh-loom-panel' },
    h(AppHeader, { state, store }),
    h(TabBar, { state, store }),
    h('div', { className: 'dsh-loom-main' },
      state.error !== null ? h(ErrorBanner, { message: state.error, onDismiss: () => store.dismissError(), onRetry: () => store.refresh() }) : null,
      state.notice !== null ? h(NoticeBanner, { message: state.notice, onDismiss: () => store.dismissNotice() }) : null,
      loading ? h('div', { className: 'dsh-loom-body' }, h(StateBlock, { icon: 'loom', title: 'Loading Loom', hint: 'Reading the store and the indexed projects.', action: h(Spinner, { label: 'Working' }) })) : viewFor(state, store),
    ),
    h(AppFooter, { state }),
  )
}
