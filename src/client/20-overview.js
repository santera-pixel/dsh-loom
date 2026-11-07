// Loom client half — Overview: projects, index form, selected project health.

/** One project tile. */
function ProjectCard({ project, selected, onSelect, onDelete }) {
  const statusTone = project.status === 'indexing' ? 'busy' : project.status === 'error' ? 'error' : project.nodes > 0 ? 'ok' : 'idle'
  return h(
    'article',
    {
      className: cx('dsh-loom-card', selected && 'is-selected'),
      onClick: () => onSelect(project.id),
      role: 'button',
      tabIndex: 0,
      onKeyDown: (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onSelect(project.id)
        }
      },
    },
    h(
      'div',
      { className: 'dsh-loom-card-head' },
      h('span', { className: 'dsh-loom-card-name', title: project.name }, project.name),
      h(Badge, { tone: statusTone }, project.status),
    ),
    h('div', { className: 'dsh-loom-card-root', title: project.root }, project.root),
    h(
      'div',
      { className: 'dsh-loom-metrics' },
      h('span', null, h('b', null, count(project.nodes)), ' nodes'),
      h('span', null, h('b', null, count(project.edges)), ' edges'),
      h('span', null, h('b', null, count(project.files)), ' files'),
    ),
    h(
      'div',
      { className: 'dsh-loom-row' },
      h('span', { className: 'dsh-loom-muted' }, `indexed ${ago(project.lastIndexedAt)}`),
      h('span', { className: 'dsh-loom-spacer' }),
      h(Button, { icon: 'trash', danger: true, title: 'Remove this project', onClick: (event) => { event.stopPropagation(); onDelete(project.id) } }, 'Remove'),
    ),
  )
}

/** Root path + optional name, submitted to POST /projects/index. */
function IndexForm({ store, state, onDone }) {
  const [root, setRoot] = React.useState('')
  const [name, setName] = React.useState('')
  const busy = state.busy
  const submit = async (event) => {
    event.preventDefault()
    const trimmed = root.trim()
    if (trimmed === '') return
    await store.startIndex({ root: trimmed, name: name.trim() })
    setRoot('')
    setName('')
    if (onDone) onDone()
  }
  return h(
    'form',
    { className: 'dsh-loom-form is-column', onSubmit: submit },
    h(
      'label',
      { className: 'dsh-loom-field' },
      h('span', { className: 'dsh-loom-label' }, 'Repository root'),
      h('input', {
        className: 'dsh-loom-input',
        value: root,
        placeholder: 'D:\\work\\my-service',
        spellCheck: false,
        onChange: (event) => setRoot(event.target.value),
      }),
    ),
    h(
      'label',
      { className: 'dsh-loom-field' },
      h('span', { className: 'dsh-loom-label' }, 'Display name (optional)'),
      h('input', {
        className: 'dsh-loom-input',
        value: name,
        placeholder: 'my-service',
        spellCheck: false,
        onChange: (event) => setName(event.target.value),
      }),
    ),
    h(
      'div',
      { className: 'dsh-loom-row' },
      h(Button, { primary: true, icon: 'play', disabled: busy || root.trim() === '' }, busy ? 'Starting…' : 'Index repository'),
      h(Button, { icon: 'close', onClick: onDone }, 'Cancel'),
    ),
  )
}

/** Language mix as proportional bars. */
function LanguageBars({ languages }) {
  const entries = Object.entries(languages || {}).sort((left, right) => right[1] - left[1])
  if (entries.length === 0) return h('div', { className: 'dsh-loom-muted' }, 'No languages recorded yet.')
  const total = entries.reduce((sum, entry) => sum + entry[1], 0) || 1
  return h(
    'div',
    { className: 'dsh-loom-list' },
    entries.slice(0, 8).map(([language, files]) =>
      h(
        'div',
        { key: language, className: 'dsh-loom-list-row' },
        h('span', { style: { minWidth: 92 } }, language),
        h(
          'span',
          { style: { flex: '1 1 auto', height: 6, borderRadius: 3, background: 'var(--dsw-alias-bg-layer-2)', overflow: 'hidden' } },
          h('span', {
            style: {
              display: 'block',
              height: '100%',
              width: `${Math.max(2, Math.round((files / total) * 100))}%`,
              background: 'var(--dsw-alias-brand-primary)',
            },
          }),
        ),
        h('span', { className: 'dsh-loom-muted' }, `${count(files)} file${files === 1 ? '' : 's'}`),
      ),
    ),
  )
}

/** Selected project: the answer first (counts), then languages and heavy files. */
function ProjectDetail({ state, store }) {
  const detail = state.detail
  if (detail === null || detail.project === undefined) {
    return h(StateBlock, {
      icon: 'graph',
      title: 'No project selected',
      hint: 'Pick a repository above, or index a new one to build its graph.',
    })
  }
  const project = detail.project
  const stats = detail.stats
  const run = detail.run
  const statusTone = project.status === 'indexing' ? 'busy' : project.status === 'error' ? 'error' : project.nodes > 0 ? 'ok' : 'idle'
  const summary = stats === undefined
    ? h('div', { className: 'dsh-loom-muted' }, 'No graph stored yet.')
    : h(StatGrid, {
        stats: [
          { label: 'Nodes', value: count(stats.nodes) },
          { label: 'Edges', value: count(stats.edges) },
          { label: 'Symbols', value: count(stats.symbols) },
          { label: 'Files', value: count(stats.files), hint: `updated ${ago(stats.updatedAt)}` },
        ],
      })
  return h(
    'div',
    { className: 'dsh-loom-stack' },
    h(Section, {
      title: 'Index health',
      meta: project.root,
      actions: h(Badge, { tone: statusTone }, project.status),
    },
    summary,
    run !== undefined && run !== null && run.phase !== 'done'
      ? h('div', { className: 'dsh-loom-row' }, h(Spinner, { label: `${run.phase} — ${count(run.filesDone)}/${count(run.filesTotal)} files` }))
      : null,
    h(
      'div',
      { className: 'dsh-loom-row' },
      h(Button, { icon: 'refresh', onClick: () => store.reindexSelected() }, 'Re-index'),
      project.status === 'indexing' ? h(Button, { icon: 'stop', onClick: () => store.cancelIndex() }, 'Cancel run') : null,
    ),
    ),
    h(Split, {
      aside: h(Section, { title: 'Languages', meta: `${Object.keys(project.languages || {}).length}` },
        h(LanguageBars, { languages: project.languages }),
      ),
      children: [
        stats !== undefined && Array.isArray(stats.topFiles) && stats.topFiles.length > 0
          ? h(Section, { title: 'Largest files', meta: `${stats.topFiles.length} shown` },
            h('div', { className: 'dsh-loom-list' },
              stats.topFiles.map((entry) =>
                h(
                  'div',
                  { key: entry.file, className: 'dsh-loom-list-row' },
                  h(Icon, { name: 'file', size: 14 }),
                  h('span', { className: 'dsh-loom-grow', title: entry.file }, entry.file),
                  h('span', { className: 'dsh-loom-muted' }, `${count(entry.count ?? entry.nodes)} nodes`),
                ),
              ),
            ),
          )
          : h(Section, { title: 'Largest files' },
            h('div', { className: 'dsh-loom-muted' }, 'No file sizes recorded for this graph.'),
          ),
      ],
    }),
  )
}

/** Overview tab. */
function OverviewView({ store, state }) {
  const [indexing, setIndexing] = React.useState(false)
  const projects = state.status !== null && Array.isArray(state.status.projects) ? state.status.projects : []
  // An empty string means "nothing happened": the store reports recovery as ''
  // after a clean load, so only a non-empty message is worth a banner.
  const recoveryText = state.status === null ? '' : String(state.status.recovery?.reason ?? state.status.recovery ?? '').trim()
  const recovery = recoveryText === '' ? null : recoveryText
  const nodes = projects.reduce((sum, project) => sum + (project.nodes || 0), 0)
  const edges = projects.reduce((sum, project) => sum + (project.edges || 0), 0)
  return h(
    'div',
    { className: 'dsh-loom-body' },
    h(PageHead, {
      eyebrow: 'Repository memory',
      title: 'Overview',
      meta: `${projects.length} repositor${projects.length === 1 ? 'y' : 'ies'} · ${count(nodes)} nodes · ${count(edges)} edges`,
      actions: [
        h(Button, { key: 'index', icon: 'plus', primary: projects.length === 0, onClick: () => setIndexing((value) => !value) }, indexing ? 'Hide form' : 'Index repository'),
        h(Button, { key: 'refresh', icon: 'refresh', onClick: () => store.refresh(), disabled: state.busy }, 'Refresh'),
      ],
    }),
    recovery !== null
      ? h('div', { className: 'dsh-loom-error' },
        h('div', null, `Recovered from a damaged store file: ${recovery} (quarantined).`),
      )
      : null,
    indexing
      ? h(Section, { title: 'Index a repository', meta: 'read once, then queried as a graph' },
        h(IndexForm, { store, state, onDone: () => setIndexing(false) }),
      )
      : null,
    h(Section, { title: 'Projects', meta: `${projects.length} indexed` },
      projects.length === 0
        ? h(StateBlock, {
          icon: 'loom',
          title: 'No repositories indexed yet',
          hint: 'Loom reads a repository once and keeps a graph of its files, symbols and call edges — then hands that graph to your agent as tools.',
          action: h(Button, { primary: true, icon: 'plus', onClick: () => setIndexing(true) }, 'Index your first repository'),
        })
        : h('div', { className: 'dsh-loom-cards' },
          projects.map((project) =>
            h(ProjectCard, {
              key: project.id,
              project,
              selected: state.selectedId === project.id,
              onSelect: (id) => store.selectProject(id),
              onDelete: (id) => store.removeProject(id),
            }),
          ),
        ),
    ),
    state.selectedId !== null ? h(ProjectDetail, { state, store }) : null,
  )
}
