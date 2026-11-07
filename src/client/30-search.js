// Explore tab: ranked graph search, plus a source reader for the selected hit.
// The outline lives here too — reading a file and searching the graph are the
// same "where is this thing" question at two different zooms.

function SearchRow({ hit, selected, onSelect }) {
  return h(
    'div',
    { className: cx('dsh-loom-list-row', selected && 'is-selected'), onClick: onSelect, role: 'button', tabIndex: 0 },
    h('div', { className: 'dsh-loom-row' },
      h(Badge, { tone: hit.label === 'File' ? 'idle' : 'ok' }, hit.label),
      h('span', { className: 'dsh-loom-card-name' }, hit.name),
      h('span', { className: 'dsh-loom-muted' }, `${hit.file}:${hit.line}`),
    ),
    h('div', { className: 'dsh-loom-muted' }, hit.qname),
  )
}

function SourceReader({ projectId, reference }) {
  const { data, error, loading } = useAsync(() => fetchSnippet(projectId, reference, 10), [projectId, reference])
  if (loading) return h(Spinner, { label: 'Reading source' })
  if (error) return h('div', { className: 'dsh-loom-error' }, error.message)
  // The route answers { reference, node, file, startLine, endLine, text }; an
  // unresolved reference answers only { reference } (or a null snippet).
  const snippet = data === undefined || data === null ? undefined : data.snippet !== undefined ? data.snippet : data.text !== undefined ? data : undefined
  if (!snippet) return h('div', { className: 'dsh-loom-muted' }, 'No source for this symbol (it may be a container or unresolved).')
  return h('div', null,
    h('div', { className: 'dsh-loom-row dsh-loom-muted' }, `${snippet.file}:${snippet.startLine}–${snippet.endLine}`),
    h('pre', { className: 'dsh-loom-code' }, snippet.text),
  )
}

function SearchView({ store, state }) {
  const [text, setText] = React.useState('')
  const [submitted, setSubmitted] = React.useState('')
  const [selected, setSelected] = React.useState(undefined)
  const projectId = activeProjectId(state)
  const { data, error, loading } = useAsync(
    () => (submitted === '' || projectId === '' ? Promise.resolve({ results: [] }) : fetchSearch(projectId, submitted, 60)),
    [projectId, submitted],
  )
  const run = (event) => {
    event.preventDefault()
    setSubmitted(text.trim())
    setSelected(undefined)
  }
  return h('div', { className: 'dsh-loom-body' },
    h('form', { className: 'dsh-loom-form', onSubmit: run },
      h('input', { className: 'dsh-loom-input', value: text, placeholder: 'Search symbols, files, signatures…', onChange: (event) => setText(event.target.value) }),
      h(Button, { primary: true, onClick: run }, 'Search'),
    ),
    loading ? h(Spinner, { label: 'Searching' }) : null,
    error ? h('div', { className: 'dsh-loom-error' }, error.message) : null,
    data && data.results && data.results.length === 0 && submitted !== ''
      ? h(Empty, { icon: 'search', title: 'No matches', hint: 'Try a shorter term, or the file name.' })
      : null,
    data && data.results && data.results.length > 0
      ? h('div', { className: 'dsh-loom-list' },
        h('div', { className: 'dsh-loom-muted' }, `${data.results.length} result(s) for “${submitted}”`),
        data.results.map((hit) => h(SearchRow, { key: hit.id, hit, selected: selected === hit.qname, onSelect: () => setSelected(hit.qname) })),
      )
      : null,
    selected ? h('div', { className: 'dsh-loom-card' }, h(SourceReader, { projectId, reference: selected })) : null,
    h(OutlineSection, { projectId }),
  )
}

function OutlineSection({ projectId }) {
  const [file, setFile] = React.useState('')
  const [draft, setDraft] = React.useState('')
  const { data, error, loading } = useAsync(() => (file === '' ? Promise.resolve({ symbols: [] }) : fetchOutline(projectId, file)), [projectId, file])
  return h('div', null,
    h('div', { className: 'dsh-loom-sep' }),
    h('div', { className: 'dsh-loom-label' }, 'File outline'),
    h('form', { className: 'dsh-loom-form', onSubmit: (event) => { event.preventDefault(); setFile(draft.trim()) } },
      h('input', { className: 'dsh-loom-input', value: draft, placeholder: 'src/client/10-store.js', onChange: (event) => setDraft(event.target.value) }),
      h(Button, { onClick: () => setFile(draft.trim()) }, 'Outline'),
    ),
    loading ? h(Spinner, { label: 'Loading outline' }) : null,
    error ? h('div', { className: 'dsh-loom-error' }, error.message) : null,
    data && data.symbols && data.symbols.length > 0
      ? h('div', { className: 'dsh-loom-list' }, data.symbols.map((node) => h('div', { key: node.id, className: 'dsh-loom-list-row' },
        h('div', { className: 'dsh-loom-row' },
          h('span', { className: 'dsh-loom-muted' }, String(node.line).padStart(5, ' ')),
          h(Badge, { tone: 'idle' }, node.label),
          h('span', null, node.name),
        ),
      )))
      : null,
  )
}
