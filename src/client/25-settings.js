// Loom client half — Settings: index scope, caps, and defaults.

/** Comma/newline separated list ⇄ array. */
function splitList(text) {
  return String(text)
    .split(/[\n,]+/)
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '')
}

function SettingsView({ store, state }) {
  const current = state.status !== null && state.status.settings !== null && state.status.settings !== undefined ? state.status.settings : null
  const [excludes, setExcludes] = React.useState(current !== null ? (current.excludes || []).join('\n') : '')
  const [maxFiles, setMaxFiles] = React.useState(current !== null ? current.maxFiles : 20000)
  const [maxNodes, setMaxNodes] = React.useState(current !== null ? current.maxNodes : 400000)
  const [maxFileSizeKb, setMaxFileSizeKb] = React.useState(current !== null ? current.maxFileSizeKb : 1024)
  const [includeHidden, setIncludeHidden] = React.useState(current !== null ? current.includeHidden : false)
  const [indexTests, setIndexTests] = React.useState(current !== null ? current.indexTests : true)
  const [autoIndex, setAutoIndex] = React.useState(current !== null ? current.autoIndex : false)
  const [dirty, setDirty] = React.useState(false)

  React.useEffect(() => {
    if (current === null) return
    setExcludes((current.excludes || []).join('\n'))
    setMaxFiles(current.maxFiles)
    setMaxNodes(current.maxNodes)
    setMaxFileSizeKb(current.maxFileSizeKb)
    setIncludeHidden(current.includeHidden === true)
    setIndexTests(current.indexTests !== false)
    setAutoIndex(current.autoIndex === true)
    setDirty(false)
  }, [current])

  const touch = (setter) => (value) => {
    setter(value)
    setDirty(true)
  }

  const save = async (event) => {
    event.preventDefault()
    await store.saveSettings({
      excludes: splitList(excludes),
      maxFiles: Number(maxFiles) || 20000,
      maxNodes: Number(maxNodes) || 400000,
      maxFileSizeKb: Number(maxFileSizeKb) || 1024,
      includeHidden,
      indexTests,
      autoIndex,
    })
    setDirty(false)
  }

  if (current === null) {
    return h(Empty, { icon: 'settings', title: 'Settings unavailable', hint: 'The store has not reported its settings yet.' })
  }

  return h(
    'form',
    { className: 'dsh-loom-form is-column', onSubmit: save },
    h(
      'div',
      { className: 'dsh-loom-field' },
      h('span', { className: 'dsh-loom-label' }, 'Exclude patterns'),
      h('span', { className: 'dsh-loom-muted' }, 'One per line. Glob syntax: *, **, ?, {a,b}. Applied to every project.'),
      h('textarea', {
        className: 'dsh-loom-input',
        rows: 8,
        value: excludes,
        spellCheck: false,
        onChange: (event) => touch(setExcludes)(event.target.value),
        style: { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', resize: 'vertical' },
      }),
    ),
    h(
      'div',
      { className: 'dsh-loom-row' },
      h(
        'label',
        { className: 'dsh-loom-field', style: { flex: '1 1 160px' } },
        h('span', { className: 'dsh-loom-label' }, 'Max files'),
        h('input', { className: 'dsh-loom-input', type: 'number', min: 1, value: maxFiles, onChange: (event) => touch(setMaxFiles)(event.target.value) }),
      ),
      h(
        'label',
        { className: 'dsh-loom-field', style: { flex: '1 1 160px' } },
        h('span', { className: 'dsh-loom-label' }, 'Max nodes'),
        h('input', { className: 'dsh-loom-input', type: 'number', min: 1, value: maxNodes, onChange: (event) => touch(setMaxNodes)(event.target.value) }),
      ),
      h(
        'label',
        { className: 'dsh-loom-field', style: { flex: '1 1 160px' } },
        h('span', { className: 'dsh-loom-label' }, 'Max file size (KB)'),
        h('input', { className: 'dsh-loom-input', type: 'number', min: 1, value: maxFileSizeKb, onChange: (event) => touch(setMaxFileSizeKb)(event.target.value) }),
      ),
    ),
    h(
      'label',
      { className: 'dsh-loom-row', style: { gap: 8 } },
      h('input', { type: 'checkbox', checked: includeHidden, onChange: (event) => touch(setIncludeHidden)(event.target.checked) }),
      h('span', null, 'Include hidden files and folders'),
    ),
    h(
      'label',
      { className: 'dsh-loom-row', style: { gap: 8 } },
      h('input', { type: 'checkbox', checked: indexTests, onChange: (event) => touch(setIndexTests)(event.target.checked) }),
      h('span', null, 'Index test files'),
    ),
    h(
      'label',
      { className: 'dsh-loom-row', style: { gap: 8 } },
      h('input', { type: 'checkbox', checked: autoIndex, onChange: (event) => touch(setAutoIndex)(event.target.checked) }),
      h('span', null, 'Watch indexed roots and refresh the graph after edits'),
    ),
    h(
      'div',
      { className: 'dsh-loom-row' },
      h(Button, { primary: true, icon: 'check', disabled: !dirty || state.busy }, 'Save settings'),
      dirty ? h('span', { className: 'dsh-loom-muted' }, 'Unsaved changes') : h('span', { className: 'dsh-loom-muted' }, 'Up to date'),
    ),
  )
}
