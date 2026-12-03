// Loom client — the left rail (projects) and the right column (totals, coverage).

function ProjectRail({ state, store, addInputId }) {
  const [root, setRoot] = React.useState('')
  const [name, setName] = React.useState('')
  const [preview, setPreview] = React.useState(null)
  const [inspecting, setInspecting] = React.useState(false)
  const [error, setError] = React.useState('')
  const [adding, setAdding] = React.useState(false)
  const [browsing, setBrowsing] = React.useState(false)
  const [focusedId, setFocusedId] = React.useState('')
  const projects = state.status && Array.isArray(state.status.projects) ? state.status.projects : []
  const detail = state.detail
  const project = detail && detail.project ? detail.project : null

  const inspect = async (candidate) => {
    const target = typeof candidate === 'string' ? candidate : root
    if (target.trim() === '') {
      setError('choose a folder, or paste its path')
      return
    }
    setInspecting(true)
    setError('')
    setPreview(null)
    const result = await store.inspectRoot(target.trim())
    setPreview(result)
    setInspecting(false)
  }

  // The picker's confirm: keep the folder as a recent root and read it, without
  // indexing. Nothing reaches the store until Index is pressed.
  const chooseFolder = async (path) => {
    setBrowsing(false)
    setRoot(path)
    store.rememberRoot(path)
    await inspect(path)
  }

  // Browse opens the host's own folder dialog, which is the only way to get an
  // absolute path back. When the host composes no chooser, the panel's listing
  // is the fallback — and the rail says which one it used, so a reader never
  // wonders why a different window appeared.
  const browse = async () => {
    if (hasNativePicker() !== true) {
      setBrowsing(true)
      return
    }
    setError('')
    const result = await pickNativeFolder()
    if (result.ok === true) {
      await chooseFolder(result.path)
      return
    }
    if (result.reason === 'cancelled') return
    if (result.reason === 'unavailable') {
      setBrowsing(true)
      return
    }
    setError(`the folder dialog could not open (${result.error}); use the in-panel listing instead`)
    setBrowsing(true)
  }

  const submit = async () => {
    if (root.trim() === '') {
      setError('a folder path is required')
      return
    }
    setAdding(true)
    setError('')
    const result = await store.startIndex({ root: root.trim(), name: name.trim() })
    setAdding(false)
    if (result.ok !== true) {
      setError(result.error || 'indexing could not start')
      return
    }
    setRoot('')
    setName('')
    setPreview(null)
  }

  return h(
    'div',
    { className: 'loom-rail' },
    // A store that cannot be created still answers every route (200, no
    // projects) instead of failing the load. Without this line the panel would
    // look like a fresh install while nothing could ever be saved.
    state.status && state.status.homeError
      ? h('div', { className: 'loom-warn', role: 'alert' }, `The store folder cannot be created (${state.status.homeError}). Nothing can be saved until DSH_HOME points at a writable folder.`)
      : state.status && typeof state.status.recovery === 'string' && state.status.recovery !== ''
        ? h('div', { className: 'loom-warn' }, state.status.recovery)
        : null,
    h(
      Panel,
      {
        title: 'Projects',
        hint: 'Repositories in this store. Click one to open it; the dot turns red when its last run failed.',
        accent: 'var(--cyan)',
        count: projects.length,
        tight: true,
        children: h(
          'div',
          { className: 'loom-projects' },
          projects.length === 0
            ? h(Empty, { title: 'Nothing indexed yet', hint: 'Point Loom at a repository below.' })
            : projects.map((entry) =>
                h(
                  'div',
                  {
                    key: entry.id,
                    className: cx('loom-project', state.selectedId === entry.id && 'is-active'),
                    role: 'button',
                    tabIndex: 0,
                    'aria-current': state.selectedId === entry.id ? 'true' : undefined,
                    'aria-label': `${entry.name || entry.id}, ${count(entry.nodes)} nodes, ${entry.status === 'error' ? 'last run failed' : 'indexed'}`,
                    title: entry.root,
                    onClick: () => store.selectProject(entry.id),
                    onKeyDown: (event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault()
                        store.selectProject(entry.id)
                      }
                    },
                    onFocus: () => setFocusedId(entry.id),
                    onBlur: () => setFocusedId(''),
                    style: focusedId === entry.id ? { outline: '2px solid var(--accent-hi)', outlineOffset: '1px' } : undefined,
                  },
                  h('b', null, entry.name || entry.id),
                  h(
                    'span',
                    { className: 'loom-row', style: { gap: '6px' } },
                    h(Dot, { tone: entry.status === 'error' ? 'warn' : entry.nodes > 0 ? 'good' : undefined }),
                    h('span', { className: 'loom-mono loom-trunc' }, `${count(entry.nodes)} nodes · ${ago(entry.lastIndexedAt)}`),
                    h(CopyButton, { text: entry.root, label: 'path', title: `Copy ${entry.root}` }),
                  ),
                ),
              ),
        ),
      },
    ),
    h(
      Panel,
      {
        title: 'Add project',
        hint: 'Browse to a folder, or paste its path. Inspect reads the folder without indexing it; Index reads it and stores the graph.',
        accent: 'var(--magenta)',
        tight: true,
        children: h(
          'div',
          { className: 'loom-col', style: { gap: '7px' } },
          browsing
            ? h(FolderPicker, {
                store,
                initialPath: root.trim(),
                onChoose: chooseFolder,
                onCancel: () => setBrowsing(false),
              })
            : h(
                'div',
                { className: 'loom-field' },
                h(Label, null, 'Root'),
                h(
                  'div',
                  { className: 'loom-row', style: { gap: '4px' } },
                  h('input', { id: addInputId, className: 'loom-input', placeholder: 'D:\\path\\to\\repo', value: root, onChange: (event) => setRoot(event.target.value), onKeyDown: (event) => { if (event.key === 'Enter') inspect() } }),
                  h(Button, { kind: 'ghost', icon: 'folder', onClick: browse, title: hasNativePicker() ? 'Open the system folder dialog' : 'Browse the filesystem for a folder' }, 'Browse'),
                ),
              ),
          // While the picker is open the root is still the previous value, so
          // Inspect/Index would act on a folder the user is in the middle of
          // replacing. They come back the moment the picker closes.
          browsing
            ? null
            : h('div', { className: 'loom-field' }, h(Label, null, 'Name'), h('input', { className: 'loom-input', placeholder: 'optional', value: name, onChange: (event) => setName(event.target.value) })),
          browsing
            ? null
            : h(
                'div',
                { className: 'loom-row', style: { gap: '6px' } },
                h(Button, { onClick: () => inspect(), disabled: inspecting || adding || root.trim() === '' }, inspecting ? 'reading…' : 'Inspect'),
                h(
                  Button,
                  {
                    kind: 'primary',
                    onClick: submit,
                    title: root.trim() === '' ? 'Choose a folder first' : undefined,
                    disabled: adding || root.trim() === '' || (preview !== null && preview.indexable === false),
                  },
                  adding ? 'indexing…' : 'Index',
                ),
              ),
          error !== '' ? h('div', { className: 'loom-field-error' }, error) : null,
          preview !== null ? h(InspectPreview, { preview }) : null,
        ),
      },
    ),
    project !== null
      ? h(
          Panel,
          {
            title: 'Index run',
            hint: 'Progress and outcome of the run that is in flight, or of the last one.',
            accent: 'var(--lime)',
            actions:
              project.status === 'indexing'
                ? h(Button, { kind: 'ghost', onClick: () => store.cancelIndex && store.cancelIndex() }, 'Stop')
                : h(Button, { kind: 'ghost', onClick: () => store.reindexSelected() }, 'Re-index'),
            tight: true,
            children: h(ProgressLines, { project, run: detail.run }),
          },
        )
      : null,
  )
}

function InspectPreview({ preview }) {
  const ok = preview.indexable === true
  return h(
    'div',
    { className: cx('loom-preview', ok ? 'is-ok' : 'is-blocked') },
    h(
      'div',
      { className: 'loom-row', style: { gap: '6px' } },
      h(Dot, { tone: ok ? 'good' : 'warn' }),
      h('span', { className: 'loom-mono', style: { fontSize: '10px' } }, ok ? `${count(preview.files)} files · ${count(preview.bytes)} bytes` : preview.reason || preview.code || 'not indexable'),
    ),
    Array.isArray(preview.languages) && preview.languages.length > 0
      ? h(
          'div',
          { className: 'loom-row', style: { flexWrap: 'wrap', gap: '4px' } },
          preview.languages.slice(0, 5).map((entry) =>
            h('span', { key: entry.language, className: 'loom-pill' }, `${entry.language} ${count(entry.files)}`),
          ),
        )
      : null,
    Array.isArray(preview.warnings) && preview.warnings.length > 0
      ? h('ul', null, preview.warnings.slice(0, 4).map((warning, index) => h('li', { key: index }, warning)))
      : null,
  )
}

function SideColumn({ state, onOpenFile }) {
  const detail = state.detail
  const project = detail && detail.project ? detail.project : null
  const stats = detail && detail.stats ? detail.stats : null
  const byLabel = stats && stats.byLabel ? Object.entries(stats.byLabel) : []
  const languages = project && project.languages ? Object.entries(project.languages).sort((a, b) => b[1] - a[1]) : []
  const topFiles = stats && Array.isArray(stats.topFiles) ? stats.topFiles : []
  const warnings = project && Array.isArray(project.warnings) ? project.warnings : []
  const skipped = project && Array.isArray(project.skipped) ? project.skipped : []
  const broken = project && Array.isArray(project.extractorErrors) ? project.extractorErrors : []

  return h(
    'div',
    { className: 'loom-side' },
    h(
      Panel,
      {
        title: 'Totals',
        hint: 'What the stored graph holds, plus the files that contribute the most nodes.',
        accent: 'var(--magenta)',
        tight: true,
        children:
          project === null
            ? h(Empty, { title: 'No project', hint: 'Select one on the left.' })
            : h(
                React.Fragment,
                null,
                h(
                  'div',
                  { className: 'loom-row', style: { alignItems: 'flex-start', gap: '10px' } },
                  h('div', { className: 'loom-hero-big' }, h('b', null, count(project.nodes)), h('span', null, 'nodes')),
                  h('div', { className: 'loom-hero-big' }, h('b', null, count(project.edges)), h('span', null, 'edges')),
                  h('div', { className: 'loom-hero-big' }, h('b', null, count(stats ? stats.symbols : 0)), h('span', null, 'symbols')),
                ),
                h('div', { className: 'loom-row' }, h('span', { className: 'loom-label' }, 'largest files'), h('span', { className: 'loom-spacer' }), h('span', { className: 'loom-mono loom-muted' }, count(project.files))),
                h(Spark, { values: topFiles.map((entry) => entry.count) }),
                h(
                  'div',
                  { className: 'loom-list' },
                  topFiles.slice(0, 4).map((entry) =>
                    h(
                      Row,
                      {
                        key: entry.file,
                        title: `${entry.file} · ${count(entry.count)} nodes. Click to outline this file.`,
                        label: `Outline ${entry.file}`,
                        onClick: onOpenFile ? () => onOpenFile(entry.file) : undefined,
                      },
                      h('span', { className: 'loom-trunc loom-mono', style: { fontSize: '10px' } }, shortFile(entry.file)),
                      h('span', { className: 'loom-spacer' }),
                      h('em', { className: 'loom-mono loom-muted' }, count(entry.count)),
                      h(CopyButton, { text: entry.file, label: 'path' }),
                    ),
                  ),
                ),
              ),
      },
    ),
    h(
      Panel,
      {
        title: 'Languages',
        hint: 'Files per language, as the indexer classified them.',
        accent: 'var(--green)',
        count: languages.length,
        tight: true,
        children:
          languages.length === 0
            ? h(Empty, { title: 'No language data', hint: 'Indexed files report their language here.' })
            : h(
                'div',
                { className: 'loom-col', style: { gap: '5px' } },
                languages.slice(0, 5).map(([language, files]) =>
                  h(
                    'div',
                    { key: language, className: 'loom-col', style: { gap: '3px' } },
                    h(
                      'div',
                      { className: 'loom-row' },
                      h('span', { className: 'loom-mono', style: { fontSize: '10px' } }, language),
                      h('span', { className: 'loom-spacer' }),
                      h('em', { className: 'loom-mono loom-muted' }, count(files)),
                    ),
                    h(Meter, { value: files, max: languages[0][1], tone: 'cyan' }),
                  ),
                ),
              ),
      },
    ),
    project !== null
      ? h(
          Panel,
          {
            title: 'Health',
            hint: 'Every signal the last index run produced: warnings, paths the walker skipped, and files whose extractor failed. Hover a row to see what it counts.',
            accent: 'var(--amber)',
            count: warnings.length + skipped.length + broken.length,
            tight: true,
            children: h(HealthList, { warnings, skipped, broken, onOpenFile }),
          },
        )
      : null,
  )
}

/**
 * The health list. A bare number next to "Health" is a score with no meaning,
 * so each signal gets a plain-language label, a count and a hover explanation,
 * and a clean run says so instead of rendering an empty panel. Each row opens
 * to the paths behind the count, and a path opens its file.
 */
function HealthList({ warnings, skipped, broken, onOpenFile }) {
  const [open, setOpen] = React.useState('')
  const [focused, setFocused] = React.useState('')
  const rows = []
  if (warnings.length > 0) {
    rows.push({
      key: 'warnings',
      label: 'Index warnings',
      value: warnings.length,
      why: 'The run finished but reported something: a cap was reached, an import did not resolve, or an extractor was only partially sure.',
      detail: warnings,
    })
  }
  if (skipped.length > 0) {
    rows.push({
      key: 'skipped',
      label: 'Paths skipped',
      value: skipped.length,
      why: 'Entries the walker left out on purpose: symlinks, lockfiles, binary files, excluded folders, or files larger than the size cap.',
      detail: skipped.slice(0, 4).map((entry) => (typeof entry === 'string' ? entry : `${entry.file} — ${entry.reason}`)),
      files: skipped.slice(0, 4).map((entry) => (typeof entry === 'string' ? entry : entry.file)).filter(Boolean),
    })
  }
  if (broken.length > 0) {
    rows.push({
      key: 'errors',
      label: 'Extractor errors',
      value: broken.length,
      why: 'Files whose language extractor threw. Each keeps its File node, but its symbols and calls are missing from the graph.',
      detail: broken.slice(0, 4).map((entry) => (typeof entry === 'string' ? entry : entry.file || String(entry))),
      files: broken.slice(0, 4).map((entry) => (typeof entry === 'string' ? entry : entry.file)).filter(Boolean),
    })
  }
  if (rows.length === 0) {
    return h(
      'div',
      { className: 'loom-col', style: { gap: '4px' } },
      h('div', { className: 'loom-row', style: { gap: '6px' } }, h(Dot, { tone: 'good' }), h('span', { className: 'loom-mono', style: { fontSize: '10px', color: 'var(--green)' } }, 'clean run')),
      h('span', { className: 'loom-hint-line' }, 'Every file the walker reached was read, and every extractor finished.'),
    )
  }
  return h(
    'div',
    { className: 'loom-health' },
    rows.map((row) => {
      const expanded = open === row.key
      return h(
        React.Fragment,
        { key: row.key },
        h(
          'div',
          {
            className: 'loom-health-row',
            title: row.why,
            role: 'button',
            tabIndex: 0,
            'aria-expanded': expanded ? 'true' : 'false',
            'aria-label': `${row.label}: ${count(row.value)}. ${expanded ? 'Hide' : 'Show'} the entries.`,
            onClick: () => setOpen(expanded ? '' : row.key),
            onKeyDown: (event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                setOpen(expanded ? '' : row.key)
              }
            },
            onFocus: () => setFocused(row.key),
            onBlur: () => setFocused(''),
            style: focused === row.key ? { outline: '2px solid var(--accent-hi)', outlineOffset: '1px', cursor: 'pointer' } : { cursor: 'pointer' },
          },
          h(Dot, { tone: 'warn' }),
          h('span', { className: 'loom-health-label' }, row.label),
          h('span', { className: 'loom-spacer' }),
          h('em', { className: 'loom-mono' }, count(row.value)),
          h('span', { className: 'loom-mono loom-muted', style: { fontSize: '9px' } }, expanded ? '▾' : '▸'),
        ),
        expanded
          ? h(
              'div',
              { className: 'loom-health-detail', style: { paddingLeft: '12px' } },
              h(
                'ul',
                null,
                row.detail.map((line, index) =>
                  h(
                    'li',
                    { key: index, title: line },
                    row.files && row.files[index] && onOpenFile
                      ? h(Link, { onClick: () => onOpenFile(row.files[index]), title: `Outline ${row.files[index]}`, label: `Outline ${row.files[index]}` }, line)
                      : line,
                  ),
                ),
              ),
            )
          : null,
      )
    }),
  )
}

function CardsRow({ state, store, onInspect, selected, onOpenTab, onOpenFile }) {
  const detail = state.detail
  const project = detail && detail.project ? detail.project : null
  const stats = detail && detail.stats ? detail.stats : null
  const graph = state.graph
  const data = React.useMemo(() => heroData(graph && graph.nodes ? graph.nodes : [], graph && graph.edges ? graph.edges : []), [graph])
  const byLabel = stats && stats.byLabel ? Object.entries(stats.byLabel).sort((a, b) => b[1] - a[1]) : []
  const byType = stats && stats.byType ? Object.entries(stats.byType).sort((a, b) => b[1] - a[1]) : []
  const projectId = project !== null ? project.id : ''

  return h(
    'div',
    { className: 'loom-cards' },
    h(
      Panel,
      {
        title: 'Memory',
        hint: 'How much of the repository the last run actually read.',
        accent: 'var(--amber)',
        count: project ? project.files : undefined,
        tight: true,
        children: project === null ? h(Empty, { title: 'No project', hint: 'Index a repository to fill the board.' }) : h(ProgressLines, { project, run: detail.run }),
      },
    ),
    h(
      Panel,
      {
        title: 'Graph',
        hint: 'The slice the sphere is drawing: how many nodes it holds, and whether the node cap truncated it.',
        accent: 'var(--cyan)',
        count: data.count,
        tight: true,
        actions: h(Button, { kind: 'ghost', onClick: () => onOpenTab('schema') }, 'query →'),
        children: h(
          React.Fragment,
          null,
          h(MiniMap, { data, accent: 'var(--accent-hi)' }),
          h(
            'div',
            { className: 'loom-row', style: { gap: '6px' } },
            h('span', { className: 'loom-pill is-cool' }, `${count(graph && graph.nodes ? graph.nodes.length : 0)} shown`),
            h('span', { className: 'loom-pill' }, graph && graph.truncated ? 'truncated' : 'complete'),
            h('span', { className: 'loom-spacer' }),
            h('span', { className: 'loom-mono loom-muted' }, `${count(byType.reduce((sum, entry) => sum + entry[1], 0))} links`),
          ),
        ),
      },
    ),
    h(
      Panel,
      {
        title: 'Label mix',
        hint: 'Node kinds in the stored graph — functions, files, classes and so on.',
        accent: 'var(--violet)',
        count: byLabel.length,
        tight: true,
        actions: h(Button, { kind: 'ghost', onClick: () => onOpenTab('schema') }, 'query →'),
        children: byLabel.length === 0 ? h(Empty, { title: 'No symbols', hint: 'Labels appear once the extractors run.' }) : h(Rose, { entries: byLabel, accent: 'var(--accent)' }),
      },
    ),
    h(
      Panel,
      {
        title: 'Edge types',
        hint: 'How nodes are linked: imports, calls, inheritance, containment.',
        accent: 'var(--green)',
        count: byType.length,
        tight: true,
        actions: h(Button, { kind: 'ghost', onClick: () => onOpenTab('schema') }, 'query →'),
        children:
          byType.length === 0
            ? h(Empty, { title: 'No edges', hint: 'Imports, calls and heritage land here.' })
            : h(
                'div',
                { className: 'loom-list' },
                byType.slice(0, 6).map(([type, value]) =>
                  h(
                    Row,
                    { key: type },
                    h('span', { className: 'loom-mono', style: { fontSize: '10px' } }, type),
                    h('span', { className: 'loom-spacer' }),
                    h('em', { className: 'loom-mono loom-muted' }, count(value)),
                  ),
                ),
              ),
      },
    ),
    h(TerminalPanel, { projectId, onInspect, onOpenFile, selected }),
    h(
      Panel,
      {
        title: 'Architecture',
        hint: 'Packages and HTTP routes detected in the graph. Click a package to outline its files, or a route to read it.',
        accent: 'var(--magenta)',
        tight: true,
        children: h(ArchitectureCard, { projectId, onNavigate: store.selectProject, onOpenFile, onInspect, project, graph, arch: detail && detail.schema }),
      },
    ),
  )
}

/**
 * A package row names a top-level folder, not a file, so the click has to land
 * on something a reader can open. The graph already holds every file path, so
 * the first file under that folder is the honest target: it is the same folder
 * the count came from, and the outline shows the rest of it.
 */
function firstFileIn(packageName, graph) {
  const nodes = graph && Array.isArray(graph.nodes) ? graph.nodes : []
  const prefix = packageName === '.' ? '' : `${packageName}/`
  for (const node of nodes) {
    const file = node && typeof node.file === 'string' ? node.file : ''
    if (file === '') continue
    if (packageName === '.') {
      if (file.indexOf('/') === -1) return file
      continue
    }
    if (file.startsWith(prefix)) return file
  }
  return ''
}

function ArchitectureCard({ projectId, project, arch, graph, onOpenFile, onInspect }) {
  const loaded = useAsync(() => (projectId === '' ? Promise.resolve(null) : fetchArchitecture(projectId)), [projectId])
  const architecture = loaded.data && loaded.data.architecture ? loaded.data.architecture : null
  if (projectId === '') return h(Empty, { title: 'No project', hint: 'Select a repository to read its architecture.' })
  if (loaded.loading) return h(Loading, { title: 'Reading the architecture', hint: 'Packages, routes and hotspots come from the stored graph.' })
  if (loaded.error) {
    return h(ErrorNote, null, `The architecture could not be read: ${loaded.error.message || loaded.error}. Re-index the project, then reopen this card.`)
  }
  if (architecture === null) return h(Empty, { title: 'No architecture yet', hint: 'Index a project to see packages, routes and clusters.' })
  const packages = Array.isArray(architecture.packages) ? architecture.packages : []
  const routes = Array.isArray(architecture.routes) ? architecture.routes : []
  const hotspots = Array.isArray(architecture.hotspots) ? architecture.hotspots : []
  const labels = Array.isArray(arch && arch.labels) ? arch.labels : Array.isArray(arch && arch.nodeLabels) ? arch.nodeLabels : []
  return h(
    'div',
    { className: 'loom-col', style: { gap: '6px' } },
    h(
      'div',
      { className: 'loom-row', style: { gap: '6px', flexWrap: 'wrap' } },
      h('span', { className: 'loom-pill is-hot' }, `${count(packages.length)} packages`),
      h('span', { className: 'loom-pill is-cool' }, `${count(routes.length)} routes`),
      labels.length > 0 ? h('span', { className: 'loom-pill' }, `${labels.length} labels`) : null,
    ),
    h(
      'div',
      { className: 'loom-list' },
      packages.slice(0, 3).map((entry) => {
        const folder = entry.name || entry.dir || ''
        const target = firstFileIn(folder, graph)
        return h(
          Row,
          {
            key: folder,
            title: target === '' ? `${folder} · ${count(entry.files || 0)} files. No file path in the graph slice to open.` : `${folder} · ${count(entry.files || 0)} files. Click to outline ${target}.`,
            label: target === '' ? undefined : `Outline ${target}`,
            onClick: target !== '' && onOpenFile ? () => onOpenFile(target) : undefined,
          },
          h('span', { className: 'loom-trunc loom-mono', style: { fontSize: '10px' } }, folder),
          h('span', { className: 'loom-spacer' }),
          h('em', { className: 'loom-mono loom-muted' }, count(entry.files || 0)),
          h(CopyButton, { text: folder, label: 'path' }),
        )
      }),
    ),
    routes.length > 0
      ? h(
          'div',
          { className: 'loom-list' },
          routes.slice(0, 3).map((entry) =>
            h(
              Row,
              {
                key: `${entry.name}-${entry.file}-${entry.line}`,
                title: `${entry.name} · ${entry.file || 'no file'}${entry.line ? `:${entry.line}` : ''}`,
                label: `Read ${entry.name} in ${entry.file || 'the graph'}`,
                onClick: entry.file && onOpenFile ? () => onOpenFile(entry.file) : undefined,
              },
              h('i', { className: 'loom-kind', style: { '--accent': kindColour('Route') } }, 'R'),
              h('span', { className: 'loom-trunc loom-mono', style: { fontSize: '10px' } }, entry.name),
              h('span', { className: 'loom-spacer' }),
              h('em', { className: 'loom-mono loom-muted loom-trunc', style: { maxWidth: '110px' } }, shortFile(entry.file)),
            ),
          ),
        )
      : null,
    hotspots.length > 0
      ? h(
          'div',
          { className: 'loom-col', style: { gap: '2px' } },
          h('span', { className: 'loom-label' }, 'hotspots'),
          hotspots.slice(0, 3).map((entry) =>
            h(
              Row,
              {
                key: entry.qname,
                title: `${entry.qname} · ${entry.why}`,
                label: `Inspect ${entry.qname}`,
                onClick: onInspect ? () => onInspect({ id: entry.qname, label: entry.label, name: entry.name, file: entry.file, line: entry.line }) : undefined,
              },
              h('i', { className: 'loom-kind', style: { '--accent': kindColour(entry.label) } }, (entry.label || '?')[0]),
              h('span', { className: 'loom-trunc loom-mono', style: { fontSize: '10px' } }, entry.name),
              h('span', { className: 'loom-spacer' }),
              h('em', { className: 'loom-mono loom-muted' }, `${count(entry.callers)} in`),
            ),
          ),
        )
      : null,
  )
}
