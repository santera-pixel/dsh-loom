// Loom client half — App shell: header, tabs, body, footer.
//
// Each tab is a pure view over the shared store snapshot, so a new tab is one
// entry in TABS plus a component; nothing else in the shell changes.

const TABS = [
  { id: 'overview', label: 'Overview', icon: 'layers' },
  { id: 'settings', label: 'Settings', icon: 'settings' },
]

function ErrorBanner({ message, onDismiss, onRetry }) {
  return h(
    'div',
    { className: 'dsh-loom-error', role: 'alert' },
    h('div', null, message),
    h(
      'div',
      { className: 'dsh-loom-row' },
      onRetry ? h(Button, { icon: 'refresh', onClick: onRetry }, 'Retry') : null,
      h(Button, { icon: 'close', onClick: onDismiss }, 'Dismiss'),
    ),
  )
}

function NoticeBanner({ message, onDismiss }) {
  return h(
    'div',
    { className: 'dsh-loom-row', style: { padding: '6px 10px', borderRadius: 6, border: '1px solid var(--dsw-alias-border-l1)', background: 'var(--dsw-alias-bg-layer-1)' } },
    h(Icon, { name: 'check', size: 14 }),
    h('span', { style: { flex: '1 1 auto' } }, message),
    h(Button, { icon: 'close', onClick: onDismiss }, 'Hide'),
  )
}

/** Header row: mark, title, version, global refresh. */
function AppHeader({ state, store }) {
  const version = state.status !== null && state.status.version ? state.status.version : ''
  return h(
    'header',
    { className: 'dsh-loom-header' },
    h('span', { className: 'dsh-loom-title' }, h(Icon, { name: 'loom', size: 17 }), 'Loom'),
    version !== '' ? h(Badge, { tone: 'idle' }, `v${version}`) : null,
    h('span', { className: 'dsh-loom-spacer' }),
    state.busy ? h(Spinner) : null,
    h(Button, { icon: 'refresh', onClick: () => store.refresh(), disabled: state.busy, title: 'Reload status' }, 'Refresh'),
  )
}

/** Tab strip. */
function TabBar({ state, store }) {
  return h(
    'nav',
    { className: 'dsh-loom-tabs', role: 'tablist' },
    TABS.map((tab) =>
      h(
        'button',
        {
          key: tab.id,
          type: 'button',
          role: 'tab',
          'aria-selected': state.tab === tab.id ? 'true' : 'false',
          className: cx('dsh-loom-tab', state.tab === tab.id && 'is-active'),
          onClick: () => store.setTab(tab.id),
        },
        h(Icon, { name: tab.icon, size: 14 }),
        tab.label,
      ),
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
  return h(
    'footer',
    { className: 'dsh-loom-footer' },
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

/** Mounted panel body. */
function App({ store }) {
  const state = useStore(store)
  // Load once per mount; the store itself is owned by the plugin lifecycle.
  React.useEffect(() => {
    void store.boot()
  }, [store])

  let view = null
  if (state.loading && !state.ready) {
    view = h('div', { className: 'dsh-loom-empty' }, h(Spinner, { label: 'Loading Loom…' }))
  } else if (state.tab === 'settings') {
    view = h(SettingsView, { store, state })
  } else {
    view = h(OverviewView, { store, state })
  }

  return h(
    'div',
    { className: 'dsh-loom-panel' },
    h(AppHeader, { state, store }),
    h(TabBar, { state, store }),
    h(
      'div',
      { className: 'dsh-loom-body' },
      state.error !== null ? h(ErrorBanner, { message: state.error, onDismiss: () => store.dismissError(), onRetry: () => store.refresh() }) : null,
      state.notice !== null ? h(NoticeBanner, { message: state.notice, onDismiss: () => store.dismissNotice() }) : null,
      view,
    ),
    h(AppFooter, { state }),
  )
}
