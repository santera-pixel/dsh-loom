// Loom client — the shell. One board: projects left, sphere centre, totals right.

function TopBar({ state, store, onDossier }) {
  const projects = state.status && Array.isArray(state.status.projects) ? state.status.projects : []
  const detail = state.detail
  const project = detail && detail.project ? detail.project : null
  const stats = detail && detail.stats ? detail.stats : null
  const indexing = project !== null && (project.status === 'indexing' || (detail.run !== null && detail.run !== undefined && detail.run.phase !== 'done' && detail.run.phase !== 'cancelled'))

  return h(
    'div',
    { className: 'loom-top' },
    h(
      'div',
      { className: 'loom-word' },
      h('b', null, 'LOOM'),
      h('span', null, 'codebase memory · graph instrument'),
    ),
    indexing ? h('span', { className: 'loom-live' }, h('i', null), 'indexing') : null,
    h(
      'div',
      { className: 'loom-kpis' },
      h(Kpi, { label: 'nodes', value: count(project ? project.nodes : 0), note: project ? project.name : 'no project', tone: 'hot', hint: 'Every file, symbol, package and route Loom stored for this project.' }),
      h(Kpi, { label: 'edges', value: count(project ? project.edges : 0), note: stats ? `${count(stats.symbols)} symbols` : '—', tone: 'cool', hint: 'One link per import, call, inheritance or containment relationship.' }),
      h(Kpi, { label: 'files', value: count(project ? project.files : 0), note: project ? ago(project.lastIndexedAt) : 'never', hint: 'Files read by the last index run, and when that run finished.' }),
      h(Kpi, { label: 'projects', value: count(projects.length), note: state.status ? state.status.version : '', hint: 'Repositories in this store, and the running plugin version.' }),
    ),
    h(
      'div',
      { className: 'loom-row', style: { gap: '6px' } },
      h(Button, { kind: 'ghost', icon: 'book', onClick: onDossier }, 'Dossier'),
      h(Button, { kind: 'ghost', icon: 'refresh', onClick: () => store.refresh() }, 'Refresh'),
      project !== null ? h(Button, { kind: 'ghost', icon: 'play', onClick: () => store.reindexSelected() }, 'Re-index') : null,
    ),
  )
}

function NodePeek({ projectId, nodeId, node: known, onClose }) {
  const loaded = useAsync(() => (projectId === '' || nodeId === '' ? Promise.resolve(null) : fetchSnippet(projectId, nodeId, 8)), [projectId, nodeId])
  const payload = loaded.data
  // The name and kind are already in the graph slice, so the peek is useful the
  // instant it opens; only the source body waits on the snippet route.
  const node = payload && payload.node ? payload.node : known ?? null
  return h(
    'div',
    { className: 'loom-peek' },
    h(
      'div',
      { className: 'loom-row' },
      node !== null ? h('i', { className: 'loom-kind', style: { '--accent': kindColour(node.label) } }, (node.label || '?')[0]) : null,
      h('span', { className: 'loom-mono loom-trunc', style: { fontSize: '11px' } }, node !== null ? node.name : nodeId),
      h('span', { className: 'loom-spacer' }),
      h('button', { type: 'button', className: 'loom-btn is-ghost', onClick: onClose, 'aria-label': 'Close inspector' }, h(Icon, { name: 'close', size: 12 })),
    ),
    node !== null ? h('div', { className: 'loom-mono loom-muted loom-trunc', style: { fontSize: '9.5px' } }, `${node.label} · ${node.file || '—'}`) : null,
    payload && payload.code ? h('pre', { className: 'loom-code', style: { maxHeight: '180px' } }, payload.code) : h('div', { className: 'loom-mono loom-muted', style: { fontSize: '10px' } }, loaded.loading ? 'reading source…' : 'no source snippet'),
  )
}

function Shell({ state, store }) {
  const [selectedNode, setSelectedNode] = React.useState('')
  const [dossier, setDossier] = React.useState(false)
  const detail = state.detail
  const project = detail && detail.project ? detail.project : null
  const graph = state.graph
  const nodes = graph && Array.isArray(graph.nodes) ? graph.nodes : []
  const edges = graph && Array.isArray(graph.edges) ? graph.edges : []
  const projectId = project !== null ? project.id : ''
  const focusNode = nodes.find((node) => node.id === selectedNode) || null

  React.useEffect(() => {
    setSelectedNode('')
  }, [projectId])

  const inspect = (nodeId) => {
    setSelectedNode(nodeId)
  }

  return h(
    'div',
    { className: 'loom' },
    h(TopBar, { state, store, onDossier: () => setDossier(true) }),
    h(
      'div',
      { className: 'loom-main' },
      h(ProjectRail, { state, store }),
      h(
        'div',
        { className: 'loom-hero' },
        h(HeroSphere, { nodes, edges, selected: selectedNode, onSelect: inspect }),
        selectedNode !== '' ? h(NodePeek, { projectId, nodeId: selectedNode, node: focusNode, onClose: () => setSelectedNode('') }) : null,
      ),
      h(SideColumn, { state }),
      h(CardsRow, { state, store, onInspect: (row) => inspect(row.id), selected: selectedNode }),
    ),
    h(
      'div',
      { className: 'loom-foot' },
      h(Dot, { tone: state.status ? 'good' : undefined }),
      h('span', null, project !== null ? project.root : 'no project selected'),
      h('span', { className: 'loom-spacer' }),
      state.notice ? h('span', { style: { color: 'var(--green)' } }, state.notice) : null,
      h('span', null, state.status ? `store ${state.status.home}` : ''),
      h('span', null, state.status ? `v${state.status.version}` : ''),
    ),
    state.error !== '' && state.error !== null
      ? h(
          'div',
          { className: 'loom-toast' },
          h(ErrorNote, null, state.error),
          h(Button, { kind: 'ghost', onClick: () => store.dismissError() }, 'Dismiss'),
        )
      : null,
    h(Dossier, { state, store, open: dossier, onClose: () => setDossier(false), focus: focusNode }),
  )
}

function App() {
  const store = React.useMemo(() => createStore(), [])
  const state = useStore(store)
  React.useEffect(() => {
    store.boot()
    return () => store.dispose()
  }, [store])

  if (state.ready !== true) {
    return h(
      'div',
      { className: 'loom' },
      h('div', { className: 'loom-boot' }, h('b', null, 'LOOM'), h('span', null, state.error ? state.error : 'opening the store…')),
    )
  }
  if (state.status === null && state.error !== null) {
    return h(
      'div',
      { className: 'loom' },
      h('div', { className: 'loom-boot' }, h('b', null, 'LOOM'), h('span', null, 'the store could not be read'), h(ErrorNote, null, state.error), h(Button, { onClick: () => store.boot() }, 'Retry')),
    )
  }
  return h(Shell, { state, store })
}
