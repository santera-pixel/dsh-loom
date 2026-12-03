// Loom client — the shell. One board: projects left, sphere centre, totals right.

/** Sphere filters. Each keeps the labels a reader would call by that name. */
const HERO_KINDS = [
  { id: 'all', label: 'All', match: null },
  { id: 'function', label: 'Functions', match: (node) => node.label === 'Function' || node.label === 'Method' },
  { id: 'file', label: 'Files', match: (node) => node.label === 'File' || node.label === 'Folder' },
  { id: 'type', label: 'Types', match: (node) => node.label === 'Class' || node.label === 'Interface' || node.label === 'Enum' },
]

const SHORTCUTS = [
  ['d', 'open or close the dossier'],
  ['1 – 6', 'switch dossier tab'],
  ['r', 're-read the store'],
  ['?', 'this list'],
  ['Esc', 'close the dossier or this list'],
  ['drag / scroll', 'orbit and zoom the sphere'],
  ['click a dot', 'inspect that node'],
]

/** Is a run in flight for the selected project? The sphere collapses on this. */
function indexingOf(detail) {
  if (detail === null || detail === undefined) return false
  const project = detail.project
  if (project === null || project === undefined) return false
  if (project.status === 'indexing') return true
  const run = detail.run
  return run !== null && run !== undefined && run.phase !== 'done' && run.phase !== 'cancelled' && run.phase !== 'failed'
}

function TopBar({ state, store, indexing, onDossier, onHelp, onAdd }) {
  const projects = state.status && Array.isArray(state.status.projects) ? state.status.projects : []
  const detail = state.detail
  const project = detail && detail.project ? detail.project : null
  const stats = detail && detail.stats ? detail.stats : null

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
      projects.length === 0 ? h(Button, { kind: 'primary', icon: 'plus', onClick: onAdd }, 'Add repository') : null,
      h(Button, { kind: 'ghost', icon: 'book', onClick: onDossier }, 'Dossier'),
      h(Button, { kind: 'ghost', icon: 'refresh', onClick: () => store.refresh() }, 'Refresh'),
      project !== null ? h(Button, { kind: 'ghost', icon: 'play', onClick: () => store.reindexSelected() }, 'Re-index') : null,
      h(Button, { kind: 'ghost', icon: 'search', onClick: onHelp, title: 'Keyboard shortcuts (?)' }, 'Keys'),
    ),
  )
}

/** The full shortcut list; a board with hidden keys is a board with no keys. */
function ShortcutHelp({ onClose }) {
  return h(
    'div',
    { className: 'loom-help-scrim', onClick: onClose },
    h(
      'div',
      { className: 'loom-help', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Keyboard shortcuts', onClick: (event) => event.stopPropagation() },
      h('div', { className: 'loom-row' },
        h('b', { className: 'loom-help-title' }, 'KEYS'),
        h('span', { className: 'loom-spacer' }),
        h('button', { type: 'button', className: 'loom-btn is-ghost', onClick: onClose, 'aria-label': 'Close shortcuts' }, h(Icon, { name: 'close', size: 12 })),
      ),
      h('div', { className: 'loom-help-grid' },
        SHORTCUTS.map(([keys, meaning]) =>
          h('div', { key: keys, className: 'loom-help-row' },
            h('kbd', null, keys),
            h('span', null, meaning),
          ),
        ),
      ),
      h('span', { className: 'loom-help-foot' }, 'Shortcuts are ignored while you are typing in a field.'),
    ),
  )
}

function NodePeek({ projectId, nodeId, node: known, onClose, onOpenFile }) {
  const loaded = useAsync(() => (projectId === '' || nodeId === '' ? Promise.resolve(null) : fetchSnippet(projectId, nodeId, 8)), [projectId, nodeId])
  const payload = loaded.data
  // The name and kind are already in the graph slice, so the peek is useful the
  // instant it opens; only the source body waits on the snippet route.
  const node = payload && payload.node ? payload.node : known ?? null
  const reference = node && node.qname ? node.qname : nodeId
  const file = (payload && payload.file) || (node && node.file) || ''
  const body = payload ? payload.text || payload.code || '' : ''
  let state = null
  if (loaded.loading) {
    state = h(Loading, { title: 'Reading the source', hint: 'The snippet route reads the file the graph points at.' })
  } else if (loaded.error) {
    state = h(ErrorNote, null, `The source could not be read: ${loaded.error.message || loaded.error}. The file may have moved since the last index; re-index the project to refresh it.`)
  } else if (payload === null || payload === undefined) {
    state = h(Empty, {
      title: 'No source for this node',
      hint: 'The graph knows the symbol but the last run stored no file for it. Re-index the project to pick the file up.',
    })
  } else if (body === '') {
    state = h(Empty, {
      title: 'The file is empty at this line',
      hint: file !== '' ? `${file} exists but the stored range holds no text. Open the outline to see the symbols around it.` : 'The snippet route returned no text for this reference.',
      action: file !== '' && onOpenFile ? h(Button, { kind: 'ghost', onClick: () => onOpenFile(file) }, 'Outline the file') : null,
    })
  }
  return h(
    'div',
    { className: 'loom-peek' },
    h(
      'div',
      { className: 'loom-row' },
      node !== null ? h('i', { className: 'loom-kind', style: { '--accent': kindColour(node.label) } }, (node.label || '?')[0]) : null,
      h('span', { className: 'loom-mono loom-trunc', style: { fontSize: '11px' } }, node !== null ? node.name : nodeId),
      h(CopyButton, { text: reference, label: 'copy qname', title: `Copy ${reference}` }),
      h('span', { className: 'loom-spacer' }),
      h('button', { type: 'button', className: 'loom-btn is-ghost', onClick: onClose, 'aria-label': 'Close inspector' }, h(Icon, { name: 'close', size: 12 })),
    ),
    node !== null
      ? h(
          'div',
          { className: 'loom-row', style: { gap: '6px' } },
          h('span', { className: 'loom-mono loom-muted loom-trunc', style: { fontSize: '9.5px' }, title: file }, `${node.label} · ${file || 'no file'}`),
          file !== '' ? h(CopyButton, { text: file, label: 'path', title: `Copy ${file}` }) : null,
          h('span', { className: 'loom-spacer' }),
          file !== '' && onOpenFile ? h(Button, { kind: 'ghost', onClick: () => onOpenFile(file) }, 'Outline') : null,
        )
      : null,
    state !== null ? state : h('pre', { className: 'loom-code', style: { maxHeight: '180px' } }, body),
  )
}

/** The sphere's own controls: filters, spin, reset, close-up. */
function HeroControls({ kind, onKind, spin, onSpin, onReset }) {
  return h(
    'div',
    { className: 'loom-hero-controls' },
    HERO_KINDS.map((entry) =>
      h(
        'button',
        {
          key: entry.id,
          type: 'button',
          className: cx('loom-filter', entry.id === kind && 'is-active'),
          'aria-pressed': entry.id === kind ? 'true' : 'false',
          onClick: () => onKind(entry.id === kind ? 'all' : entry.id),
        },
        entry.label,
      ),
    ),
    h('span', { className: 'loom-spacer' }),
    h(
      'button',
      {
        type: 'button',
        className: 'loom-filter',
        'aria-pressed': spin ? 'true' : 'false',
        onClick: () => onSpin(!spin),
        title: spin
          ? 'Pause the rotation'
          : prefersReducedMotion()
            ? 'Your system asks for reduced motion, so it starts paused — this turns it back on'
            : 'Resume the rotation',
      },
      spin ? 'spin on' : 'spin off',
    ),
    h('button', { type: 'button', className: 'loom-filter', onClick: onReset, title: 'Return the camera to its opening pose' }, 'reset view'),
  )
}

function Shell({ state, store }) {
  const [selectedNode, setSelectedNode] = React.useState('')
  const [dossier, setDossier] = React.useState(false)
  const [dossierTab, setDossierTab] = React.useState(() => {
    const saved = pref('dossierTab', 'trace')
    return DOSSIER_TABS.some((entry) => entry.id === saved) ? saved : 'trace'
  })
  const [kind, setKind] = React.useState(() => {
    const saved = pref('heroKind', 'all')
    return HERO_KINDS.some((entry) => entry.id === saved) ? saved : 'all'
  })
  const [spin, setSpin] = React.useState(() => pref('heroSpin', true) !== false)
  const [resetToken, setResetToken] = React.useState(0)
  const [help, setHelp] = React.useState(false)
  // A file target is what a click on a path, a package or a hotspot lands on:
  // the dossier opens on Outline with that file already loaded.
  const [fileTarget, setFileTarget] = React.useState('')
  const [, tick] = React.useState(0)
  const addInputId = 'loom-add-root'

  const detail = state.detail
  const project = detail && detail.project ? detail.project : null
  const graph = state.graph
  const nodes = graph && Array.isArray(graph.nodes) ? graph.nodes : []
  const edges = graph && Array.isArray(graph.edges) ? graph.edges : []
  const projectId = project !== null ? project.id : ''
  const indexing = indexingOf(detail)
  const activeKind = HERO_KINDS.find((entry) => entry.id === kind) || HERO_KINDS[0]

  const shownNodes = React.useMemo(
    () => (activeKind.match === null ? nodes : nodes.filter((node) => activeKind.match(node))),
    [nodes, activeKind],
  )
  const shownEdges = React.useMemo(() => {
    if (activeKind.match === null) return edges
    const ids = new Set(shownNodes.map((node) => node.id))
    return edges.filter((edge) => ids.has(edge.from) && ids.has(edge.to))
  }, [edges, shownNodes, activeKind])

  const focusNode = shownNodes.find((node) => node.id === selectedNode) || null

  React.useEffect(() => {
    setSelectedNode('')
  }, [projectId])

  // A selection that the filter just hid must not stay in the peek.
  React.useEffect(() => {
    if (selectedNode !== '' && !shownNodes.some((node) => node.id === selectedNode)) setSelectedNode('')
  }, [shownNodes, selectedNode])

  // Relative times ("12m ago") would otherwise freeze at whatever the last
  // render said. One cheap re-render every 30 s keeps them honest.
  React.useEffect(() => {
    const id = setInterval(() => tick((value) => value + 1), 30000)
    return () => clearInterval(id)
  }, [])

  React.useEffect(() => {
    const onKey = (event) => {
      const target = event.target
      const typing =
        target !== null && target !== undefined &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable === true)
      if (event.key === 'Escape') {
        if (help) {
          setHelp(false)
          event.preventDefault()
          return
        }
        if (dossier) {
          setDossier(false)
          event.preventDefault()
        }
        return
      }
      if (typing || event.metaKey || event.ctrlKey || event.altKey) return
      const key = (event.key || '').toLowerCase()
      if (key === 'd') {
        setDossier((value) => !value)
        event.preventDefault()
      } else if (key === 'r') {
        store.refresh()
        event.preventDefault()
      } else if (key === '?') {
        setHelp((value) => !value)
        event.preventDefault()
      } else if (dossier && /^[1-6]$/.test(key)) {
        const entry = DOSSIER_TABS[Number(key) - 1]
        if (entry !== undefined) {
          setDossierTab(entry.id)
          writePrefs({ dossierTab: entry.id })
          event.preventDefault()
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [dossier, help, store])

  const inspect = (nodeId) => setSelectedNode(nodeId)
  const openDossier = (tabId) => {
    setDossier(true)
    if (tabId !== undefined) {
      setDossierTab(tabId)
      writePrefs({ dossierTab: tabId })
    }
  }
  // Every path, package and hotspot in the board lands here: the dossier opens
  // on Outline with the file loaded, so a truncated label is never a dead end.
  const openFile = (file) => {
    if (typeof file !== 'string' || file === '') return
    setFileTarget(file)
    setDossier(true)
    setDossierTab('outline')
    writePrefs({ dossierTab: 'outline' })
  }
  const chooseKind = (next) => {
    setKind(next)
    writePrefs({ heroKind: next })
  }
  const toggleSpin = (next) => {
    setSpin(next)
    writePrefs({ heroSpin: next })
  }
  const addProject = () => {
    const input = document.getElementById(addInputId)
    if (input !== null && typeof input.focus === 'function') {
      if (typeof input.scrollIntoView === 'function') input.scrollIntoView({ block: 'center' })
      input.focus()
    }
  }

  return h(
    'div',
    { className: 'loom' },
    h(TopBar, { state, store, indexing, onDossier: () => openDossier(), onHelp: () => setHelp(true), onAdd: addProject }),
    h(
      'div',
      { className: 'loom-main' },
      h(ProjectRail, { state, store, addInputId }),
      h(
        'div',
        { className: 'loom-hero' },
        h(HeroControls, {
          kind,
          onKind: chooseKind,
          spin,
          onSpin: toggleSpin,
          onReset: () => setResetToken((value) => value + 1),
        }),
        h(HeroSphere, { nodes: shownNodes, edges: shownEdges, selected: selectedNode, onSelect: inspect, spin, resetToken, indexing }),
        selectedNode !== '' ? h(NodePeek, { projectId, nodeId: selectedNode, node: focusNode, onClose: () => setSelectedNode(''), onOpenFile: openFile }) : null,
      ),
      h(SideColumn, { state, onOpenFile: openFile }),
      h(CardsRow, { state, store, onInspect: (row) => inspect(row.id), selected: selectedNode, onOpenTab: openDossier, onOpenFile: openFile }),
    ),
    h(
      'div',
      { className: 'loom-foot' },
      h(Dot, { tone: state.status ? 'good' : undefined }),
      h('span', null, project !== null ? project.root : 'no project selected'),
      project !== null ? h(CopyButton, { text: project.root, label: 'copy path' }) : null,
      h('span', { className: 'loom-spacer' }),
      state.notice ? h('span', { style: { color: 'var(--green)' } }, state.notice) : null,
      h('span', null, state.status ? `store ${state.status.home}` : ''),
      h('span', null, state.status ? `v${state.status.version}` : ''),
      h('span', null, 'd dossier · ? keys'),
    ),
    state.error !== '' && state.error !== null
      ? h(
          'div',
          { className: 'loom-toast' },
          h(ErrorNote, null, state.error),
          h(Button, { kind: 'ghost', onClick: () => store.dismissError() }, 'Dismiss'),
        )
      : null,
    help ? h(ShortcutHelp, { onClose: () => setHelp(false) }) : null,
    h(Dossier, { state, store, open: dossier, onClose: () => setDossier(false), focus: focusNode, tab: dossierTab, file: fileTarget, onOpenFile: openFile, onInspect: inspect, onTab: (next) => { setDossierTab(next); writePrefs({ dossierTab: next }) } }),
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
