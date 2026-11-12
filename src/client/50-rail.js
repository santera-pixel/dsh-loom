// Loom client — the left rail (projects) and the right column (totals, coverage).

function ProjectRail({ state, store }) {
  const [root, setRoot] = React.useState('')
  const [name, setName] = React.useState('')
  const [preview, setPreview] = React.useState(null)
  const [inspecting, setInspecting] = React.useState(false)
  const [error, setError] = React.useState('')
  const [adding, setAdding] = React.useState(false)
  const projects = state.status && Array.isArray(state.status.projects) ? state.status.projects : []
  const detail = state.detail
  const project = detail && detail.project ? detail.project : null

  const inspect = async () => {
    if (root.trim() === '') {
      setError('a folder path is required')
      return
    }
    setInspecting(true)
    setError('')
    setPreview(null)
    const result = await store.inspectRoot(root.trim())
    setPreview(result)
    setInspecting(false)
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
    h(
      Panel,
      {
        title: 'Projects',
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
                    onClick: () => store.selectProject(entry.id),
                    onKeyDown: (event) => {
                      if (event.key === 'Enter') store.selectProject(entry.id)
                    },
                  },
                  h('b', null, entry.name || entry.id),
                  h(
                    'span',
                    { className: 'loom-row', style: { gap: '6px' } },
                    h(Dot, { tone: entry.status === 'error' ? 'warn' : entry.nodes > 0 ? 'good' : undefined }),
                    h('span', { className: 'loom-mono loom-trunc' }, `${count(entry.nodes)} nodes · ${ago(entry.lastIndexedAt)}`),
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
        accent: 'var(--magenta)',
        tight: true,
        children: h(
          'div',
          { className: 'loom-col', style: { gap: '7px' } },
          h('div', { className: 'loom-field' }, h(Label, null, 'Root'), h('input', { className: 'loom-input', placeholder: 'D:\\path\\to\\repo', value: root, onChange: (event) => setRoot(event.target.value) })),
          h('div', { className: 'loom-field' }, h(Label, null, 'Name'), h('input', { className: 'loom-input', placeholder: 'optional', value: name, onChange: (event) => setName(event.target.value) })),
          h(
            'div',
            { className: 'loom-row', style: { gap: '6px' } },
            h(Button, { onClick: inspect, disabled: inspecting || adding }, inspecting ? 'reading…' : 'Inspect'),
            h(Button, { kind: 'primary', onClick: submit, disabled: adding || (preview !== null && preview.indexable === false) }, adding ? 'indexing…' : 'Index'),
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

function SideColumn({ state }) {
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
                  h('div', { className: 'loom-hero-big' }, h('b', { style: { color: 'var(--cyan)' } }, count(project.edges)), h('span', null, 'edges')),
                  h('div', { className: 'loom-hero-big' }, h('b', { style: { color: 'var(--violet)' } }, count(stats ? stats.symbols : 0)), h('span', null, 'symbols')),
                ),
                h('div', { className: 'loom-row' }, h('span', { className: 'loom-label' }, 'largest files'), h('span', { className: 'loom-spacer' }), h('span', { className: 'loom-mono loom-muted' }, count(project.files))),
                h(Spark, { values: topFiles.map((entry) => entry.count) }),
                h(
                  'div',
                  { className: 'loom-list' },
                  topFiles.slice(0, 4).map((entry) =>
                    h(
                      Row,
                      { key: entry.file, title: entry.file },
                      h('span', { className: 'loom-trunc loom-mono', style: { fontSize: '10px' } }, shortFile(entry.file)),
                      h('span', { className: 'loom-spacer' }),
                      h('em', { className: 'loom-mono loom-muted' }, count(entry.count)),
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
    warnings.length + skipped.length + broken.length > 0
      ? h(
          Panel,
          {
            title: 'Health',
            accent: 'var(--amber)',
            count: warnings.length + skipped.length + broken.length,
            tight: true,
            children: h(
              'div',
              { className: 'loom-col', style: { gap: '4px' } },
              warnings.slice(0, 3).map((warning, index) => h('div', { key: `w${index}`, className: 'loom-warn' }, warning)),
              skipped.length > 0 ? h('div', { className: 'loom-row' }, h(Dot, { tone: 'warn' }), h('span', { className: 'loom-mono' }, `${count(skipped.length)} paths skipped`)) : null,
              broken.length > 0 ? h('div', { className: 'loom-row' }, h(Dot, { tone: 'warn' }), h('span', { className: 'loom-mono' }, `${count(broken.length)} extractor errors`)) : null,
            ),
          },
        )
      : null,
  )
}

function CardsRow({ state, store, onInspect, selected }) {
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
        accent: 'var(--cyan)',
        count: data.count,
        tight: true,
        children: h(
          React.Fragment,
          null,
          h(MiniMap, { data, accent: '#22d3ee' }),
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
        accent: 'var(--violet)',
        count: byLabel.length,
        tight: true,
        children: byLabel.length === 0 ? h(Empty, { title: 'No symbols', hint: 'Labels appear once the extractors run.' }) : h(Rose, { entries: byLabel, accent: '#a78bfa' }),
      },
    ),
    h(
      Panel,
      {
        title: 'Edge types',
        accent: 'var(--green)',
        count: byType.length,
        tight: true,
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
    h(TerminalPanel, { projectId, onInspect, selected }),
    h(
      Panel,
      {
        title: 'Architecture',
        accent: 'var(--magenta)',
        tight: true,
        children: h(ArchitectureCard, { projectId, onNavigate: store.selectProject, project, arch: detail && detail.schema }),
      },
    ),
  )
}

function ArchitectureCard({ projectId, project, arch }) {
  const loaded = useAsync(() => (projectId === '' ? Promise.resolve(null) : fetchArchitecture(projectId)), [projectId])
  const architecture = loaded.data && loaded.data.architecture ? loaded.data.architecture : null
  if (loaded.loading) return h('span', { className: 'loom-mono loom-muted' }, 'reading…')
  if (architecture === null) return h(Empty, { title: 'No architecture yet', hint: 'Index a project to see packages, routes and clusters.' })
  const packages = Array.isArray(architecture.packages) ? architecture.packages : []
  const routes = Array.isArray(architecture.routes) ? architecture.routes : []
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
      packages.slice(0, 3).map((entry) =>
        h(
          Row,
          { key: entry.name || entry.dir, title: entry.dir },
          h('span', { className: 'loom-trunc loom-mono', style: { fontSize: '10px' } }, entry.name || entry.dir),
          h('span', { className: 'loom-spacer' }),
          h('em', { className: 'loom-mono loom-muted' }, count(entry.files || 0)),
        ),
      ),
    ),
  )
}
