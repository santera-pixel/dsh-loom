// Loom client — the dossier: a right-hand drawer that keeps the working tools
// from the old tab set (trace, outline, schema, ADR, settings) reachable from the
// board. The board stays the front page; the drawer is where you interrogate it.

const DOSSIER_TABS = [
  { id: 'trace', label: 'Trace', icon: 'route' },
  { id: 'outline', label: 'Outline', icon: 'tree' },
  { id: 'schema', label: 'Schema', icon: 'layers' },
  { id: 'adr', label: 'ADR', icon: 'book' },
  { id: 'settings', label: 'Settings', icon: 'settings' },
  // Appended, not inserted: the 1–5 shortcuts and the tests that pin them keep
  // pointing at the same five panels, and Traces takes 6.
  { id: 'traces', label: 'Traces', icon: 'graph' },
]

const SCHEMA_QUERY = 'MATCH (n) RETURN n.label AS label, count(*) AS nodes ORDER BY nodes DESC LIMIT 12'

function TracePanel({ projectId, defaultFrom, onInspect }) {
  // Uncontrolled on purpose: the drawer is a query console, and reading the
  // field at submit keeps the panel usable even when a host injects text
  // without firing React's change event (automation, paste helpers).
  const fromRef = React.useRef(null)
  const toRef = React.useRef(null)
  const directionRef = React.useRef(null)
  const [sent, setSent] = React.useState(null)
  const loaded = useAsync(
    () => (sent === null || projectId === '' ? Promise.resolve(null) : fetchTrace(projectId, { from: sent.from, to: sent.to, mode: 'calls', direction: sent.direction, depth: 6 })),
    [projectId, sent],
  )
  const submit = () => {
    const from = fromRef.current !== null ? String(fromRef.current.value).trim() : ''
    if (from === '') return
    setSent({
      from,
      to: toRef.current !== null ? String(toRef.current.value).trim() : '',
      direction: directionRef.current !== null ? String(directionRef.current.value) : 'out',
    })
  }
  const payload = loaded.data
  const paths = payload && Array.isArray(payload.paths) ? payload.paths : []

  return h(
    'div',
    { className: 'loom-col' },
    h(
      'div',
      { className: 'loom-form' },
      // Opening the drawer with a node selected pre-fills its qualified name:
      // a bare name only resolves when it is unique in the repository.
      h('input', {
        className: 'loom-input',
        placeholder: 'From symbol',
        defaultValue: defaultFrom || '',
        key: `from:${defaultFrom || ''}`,
        ref: fromRef,
        'aria-label': 'From symbol',
        onKeyDown: (event) => { if (event.key === 'Enter') submit() },
      }),
      h('input', {
        className: 'loom-input',
        placeholder: 'To symbol (optional)',
        ref: toRef,
        'aria-label': 'To symbol, optional',
        onKeyDown: (event) => { if (event.key === 'Enter') submit() },
      }),
      h(
        'select',
        { className: 'loom-select', ref: directionRef, defaultValue: 'out', 'aria-label': 'Direction' },
        h('option', { value: 'out' }, 'outgoing'),
        h('option', { value: 'in' }, 'incoming'),
        h('option', { value: 'both' }, 'both'),
      ),
      h(Button, { kind: 'primary', icon: 'route', onClick: submit }, 'Trace'),
    ),
    loaded.loading && sent !== null ? h(Loading, { title: 'Walking the graph', hint: `Looking for a call path from ${sent.from}.` }) : null,
    loaded.error ? h(ErrorNote, null, `The trace could not run: ${loaded.error.message || loaded.error}. Check that the project is still indexed, then trace again.`) : null,
    payload && payload.error ? h(ErrorNote, null, `${payload.error}. Name a symbol the graph knows, or clear the field and pick one from the outline.`) : null,
    payload !== null && payload !== undefined && paths.length === 0 && !loaded.loading && !loaded.error
      ? h(Empty, {
          title: 'No path',
          hint: `Nothing calls or is called along that route from ${sent !== null ? sent.from : 'that symbol'}. Try the other direction, or a name the graph knows.`,
        })
      : null,
    h(
      'div',
      { className: 'loom-list' },
      paths.map((path, index) =>
        h(
          Row,
          { key: `${index}-${path.nodes ? path.nodes.length : 0}`, title: path.nodes ? path.nodes.map((node) => node.name).join(' → ') : '' },
          h(
            'div',
            { className: 'loom-path' },
            (path.nodes || []).map((node, step) =>
              h(
                React.Fragment,
                { key: `${step}-${node.id}` },
                step > 0 ? h('span', { className: 'loom-arrow' }, '→') : null,
                onInspect && node.id
                  ? h(Link, { onClick: () => onInspect(node.id), title: `${node.id}${node.file ? ` · ${node.file}` : ''}`, label: `Inspect ${node.name}` }, node.name)
                  : h('span', { className: 'loom-mono loom-trunc', style: { fontSize: '10.5px' } }, node.name),
              ),
            ),
          ),
        ),
      ),
    ),
    payload && payload.paths && payload.paths.length > 0 ? h('span', { className: 'loom-mono loom-muted', style: { fontSize: '9.5px' } }, `${payload.paths.length} path(s)`) : null,
  )
}

function OutlinePanel({ projectId, file, onInspect }) {
  const fileRef = React.useRef(null)
  // A click on a path elsewhere in the board arrives as `file`. It seeds the
  // field once; after that the field is the reader's, so typing another path
  // still works.
  const [sent, setSent] = React.useState(typeof file === 'string' ? file : '')
  React.useEffect(() => {
    if (typeof file === 'string' && file !== '') setSent(file)
  }, [file])
  const target = sent
  const loaded = useAsync(() => (target === '' || projectId === '' ? Promise.resolve(null) : fetchOutline(projectId, target)), [projectId, target])
  const submit = () => {
    const next = fileRef.current !== null ? String(fileRef.current.value).trim() : ''
    if (next !== '') setSent(next)
  }
  const payload = loaded.data
  const symbols = payload && Array.isArray(payload.symbols) ? payload.symbols : []

  return h(
    'div',
    { className: 'loom-col' },
    h(
      'div',
      { className: 'loom-form' },
      h('input', {
        className: 'loom-input',
        placeholder: 'src/host/20-graph.js',
        ref: fileRef,
        defaultValue: target,
        key: `file:${target}`,
        'aria-label': 'File to outline',
        onKeyDown: (event) => { if (event.key === 'Enter') submit() },
      }),
      h(Button, { kind: 'primary', icon: 'tree', onClick: submit }, 'Outline'),
    ),
    payload && payload.file
      ? h(
          'div',
          { className: 'loom-row', style: { gap: '6px' } },
          h('span', { className: 'loom-mono loom-muted loom-trunc', style: { fontSize: '9.5px' }, title: payload.file }, `${payload.file} · ${payload.total} symbol(s)`),
          h(CopyButton, { text: payload.file, label: 'path', title: `Copy ${payload.file}` }),
        )
      : null,
    loaded.loading && target !== '' ? h(Loading, { title: 'Reading the file', hint: `Outlining ${target} from the stored graph.` }) : null,
    loaded.error ? h(ErrorNote, null, `The outline could not be read: ${loaded.error.message || loaded.error}. Re-index the project, then outline the file again.`) : null,
    payload !== null && payload !== undefined && symbols.length === 0 && !loaded.loading && !loaded.error
      ? h(Empty, {
          title: 'Nothing outlined',
          hint: `No symbols were stored for ${target}. Use a repository-relative path, or re-index if the file is new.`,
        })
      : null,
    h(
      'div',
      { className: 'loom-list' },
      symbols.map((symbol) =>
        h(
          Row,
          {
            key: symbol.id || `${symbol.name}-${symbol.line}`,
            title: `${symbol.id || symbol.name}${symbol.line ? ` · line ${symbol.line}` : ''}${symbol.signature ? ` · ${symbol.signature}` : ''}`,
            label: `Inspect ${symbol.name}`,
            onClick: onInspect && symbol.id ? () => onInspect(symbol.id) : undefined,
          },
          h('i', { className: 'loom-kind', style: { '--accent': kindColour(symbol.label) } }, (symbol.label || '?')[0]),
          h(
            'div',
            { className: 'loom-col', style: { gap: '0px', minWidth: 0 } },
            h('span', { className: 'loom-trunc', style: { fontSize: '11px' } }, symbol.name),
            h('span', { className: 'loom-mono loom-muted loom-trunc', style: { fontSize: '9px' } }, symbol.signature || symbol.label),
          ),
          h('span', { className: 'loom-spacer' }),
          h('span', { className: 'loom-mono loom-muted', style: { fontSize: '9px' } }, symbol.line ? `L${symbol.line}` : ''),
        ),
      ),
    ),
  )
}

function SchemaPanel({ projectId }) {
  const [query, setQuery] = React.useState(SCHEMA_QUERY)
  const [sent, setSent] = React.useState('')
  const loaded = useAsync(() => (sent === '' || projectId === '' ? Promise.resolve(null) : runQuery(projectId, sent, 100)), [projectId, sent])
  const payload = loaded.data
  const columns = payload && Array.isArray(payload.columns) ? payload.columns : []
  const rows = payload && Array.isArray(payload.rows) ? payload.rows : []
  const rowText = (row, column) => {
    const value = row[column]
    if (value === null || value === undefined) return '—'
    return typeof value === 'object' ? JSON.stringify(value) : String(value)
  }

  return h(
    'div',
    { className: 'loom-col' },
    h('textarea', { className: 'loom-input loom-cypher', spellCheck: false, value: query, onChange: (event) => setQuery(event.target.value), 'aria-label': 'Cypher query' }),
    h(
      'div',
      { className: 'loom-row' },
      h(Dot, { tone: loaded.error ? 'bad' : 'cool' }),
      h('span', { className: 'loom-mono loom-muted', style: { fontSize: '9.5px' } }, loaded.error ? 'the query was rejected' : payload ? `${payload.rowCount} row(s) of ${payload.matched} matched` : 'read-only Cypher'),
      h('span', { className: 'loom-spacer' }),
      h(CopyButton, { text: query, label: 'query', title: 'Copy this query' }),
      h(Button, { kind: 'primary', icon: 'play', disabled: query.trim() === '', onClick: () => setSent(query.trim()) }, 'Run'),
    ),
    loaded.error
      ? h(ErrorNote, null, `The query was rejected: ${loaded.error.message || loaded.error}. Only MATCH, WHERE, RETURN, ORDER BY, SKIP and LIMIT are accepted; edit the query and run it again.`)
      : null,
    columns.length > 0
      ? h(
          'table',
          { className: 'loom-table' },
          h('thead', null, h('tr', null, columns.map((column) => h('th', { key: column }, column)))),
          h('tbody', null, rows.map((row, index) => h('tr', { key: index }, columns.map((column) => h('td', { key: column }, rowText(row, column)))))),
        )
      : null,
    loaded.loading && sent !== '' ? h(Loading, { title: 'Running the query', hint: 'The graph answers from the stored index, read-only.' }) : null,
    payload !== null && payload !== undefined && columns.length === 0 && !loaded.loading && !loaded.error
      ? h(Empty, { title: 'No rows', hint: 'The query ran and matched nothing. Loosen the WHERE clause, or check the label names in the graph card.' })
      : null,
    payload && payload.truncated ? h('span', { className: 'loom-mono loom-muted', style: { fontSize: '9.5px' } }, 'truncated at the row cap') : null,
  )
}

function SettingsPanel({ state, store }) {
  const loaded = useAsync(() => fetchSettings(), [])
  const [draft, setDraft] = React.useState(null)
  const settings = draft !== null ? draft : loaded.data ? loaded.data.settings : null

  if (settings === null) {
    if (loaded.loading) return h(Loading, { title: 'Reading settings', hint: 'The store holds the caps every new index run uses.' })
    if (loaded.error) {
      return h(ErrorNote, null, `Settings could not be read: ${loaded.error.message || loaded.error}. The store may be locked by another process; reopen the dossier to retry.`)
    }
    return h(Empty, { title: 'No settings in the store', hint: 'The store answered but carried no settings block. Re-read the store with r, then open this tab again.' })
  }
  const numbers = [
    ['maxFiles', 'Max files'],
    ['maxFileSizeKb', 'Max file size (KB)'],
    ['maxNodes', 'Max nodes'],
  ]
  const update = (key, value) => setDraft({ ...settings, [key]: value })
  return h(
    'div',
    { className: 'loom-col' },
    h('span', { className: 'loom-mono loom-muted', style: { fontSize: '9.5px' } }, 'applies to every project indexed after saving'),
    numbers.map(([key, label]) =>
      h(
        'label',
        { key, className: 'loom-field' },
        h('span', { className: 'loom-mono loom-muted', style: { fontSize: '9px', textTransform: 'uppercase', letterSpacing: '.14em' } }, label),
        h('input', {
          className: 'loom-input',
          type: 'number',
          min: 1,
          value: settings[key] === undefined ? '' : String(settings[key]),
          onChange: (event) => update(key, Number(event.target.value) || 0),
        }),
      ),
    ),
    h(
      'div',
      { className: 'loom-row' },
      h('span', { className: 'loom-spacer' }),
      h(Button, {
        kind: 'primary',
        icon: 'check',
        onClick: async () => {
          const saved = await store.saveSettings(settings)
          if (saved) setDraft(null)
        },
      }, 'Save'),
    ),
  )
}

/**
 * Parse pasted caller → callee pairs, one per line.
 *
 * Accepted shapes, because a trace log is pasted, not typed:
 *   castAll -> helper
 *   castAll → helper
 *   castAll -> helper x12        (observed count)
 *   castAll -> helper *12
 * Blank lines and `#` comments are skipped. Anything without an arrow is
 * reported back as a bad line rather than silently dropped.
 */
function parseTracePairs(text) {
  const pairs = []
  const bad = []
  const lines = String(text || '').split(/\r?\n/)
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trim()
    if (line === '' || line.startsWith('#')) continue
    const match = /^(.*?)\s*(?:->|→)\s*(.*?)(?:\s*[x*]\s*(\d+))?$/.exec(line)
    if (match === null) {
      bad.push(`${index + 1}: ${line}`)
      continue
    }
    const from = match[1].trim()
    const to = match[2].trim()
    if (from === '' || to === '') {
      bad.push(`${index + 1}: ${line}`)
      continue
    }
    const pair = { from, to }
    if (match[3] !== undefined) pair.count = Number(match[3])
    pairs.push(pair)
  }
  return { pairs, bad }
}

/** Record observed caller → callee pairs as trace-tagged CALLS edges. */
function TracesPanel({ projectId }) {
  const pairsRef = React.useRef(null)
  const runRef = React.useRef(null)
  const [busy, setBusy] = React.useState(false)
  const [result, setResult] = React.useState(null)
  const [error, setError] = React.useState('')
  const [bad, setBad] = React.useState([])

  const submit = async () => {
    const parsed = parseTracePairs(pairsRef.current !== null ? pairsRef.current.value : '')
    setBad(parsed.bad)
    if (parsed.pairs.length === 0) {
      setError(parsed.bad.length > 0 ? 'No readable pair in that text.' : 'Paste at least one pair first.')
      setResult(null)
      return
    }
    setBusy(true)
    setError('')
    try {
      const payload = await ingestTraces(projectId, runRef.current !== null ? runRef.current.value : '', parsed.pairs)
      setResult(payload)
    } catch (failure) {
      setResult(null)
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setBusy(false)
    }
  }

  const unresolved = result && Array.isArray(result.unresolved) ? result.unresolved : []

  return h(
    'div',
    { className: 'loom-col' },
    h('span', { className: 'loom-mono loom-muted', style: { fontSize: '9.5px' } }, 'one pair per line: caller -> callee, optionally xN for the observed count'),
    h('textarea', {
      className: 'loom-input loom-cypher',
      spellCheck: false,
      placeholder: 'castAll -> helper\nparseConfig → readFile x3',
      ref: pairsRef,
      'aria-label': 'Observed call pairs',
    }),
    h(
      'div',
      { className: 'loom-row' },
      h('input', { className: 'loom-input', placeholder: 'Run label (optional)', ref: runRef, 'aria-label': 'Run label' }),
      h(Button, { kind: 'primary', icon: 'graph', onClick: submit, disabled: busy || projectId === '' }, busy ? 'recording…' : 'Record'),
    ),
    error !== '' ? h(ErrorNote, null, error) : null,
    bad.length > 0 ? h('span', { className: 'loom-field-error' }, `skipped ${bad.length} unreadable line(s): ${bad.slice(0, 3).join(' · ')}`) : null,
    result !== null
      ? h(
          'div',
          { className: 'loom-col', style: { gap: '4px' } },
          h(
            'div',
            { className: 'loom-row' },
            h(Dot, { tone: result.recorded > 0 ? 'good' : 'warn' }),
            h('span', { className: 'loom-mono', style: { fontSize: '10.5px' } }, `recorded ${count(result.recorded)} of ${count(result.pairs)} pair(s) under run “${result.run}”`),
          ),
          unresolved.length > 0
            ? h(
                'div',
                { className: 'loom-col', style: { gap: '2px' } },
                h('span', { className: 'loom-label' }, `unresolved ${unresolved.length}`),
                unresolved.slice(0, 8).map((entry) => h('span', { key: entry, className: 'loom-mono loom-muted loom-trunc', style: { fontSize: '9.5px' } }, entry)),
              )
            : h('span', { className: 'loom-mono loom-muted', style: { fontSize: '9.5px' } }, 'every endpoint resolved'),
        )
      : null,
  )
}

function Dossier({ state, store, open, onClose, focus, tab, file, onOpenFile, onInspect, onTab }) {
  const detail = state.detail
  const projectId = detail && detail.project ? detail.project.id : ''
  const defaultFrom = focus !== null && focus !== undefined && typeof focus.qname === 'string' ? focus.qname : ''
  const drawerRef = React.useRef(null)
  const openerRef = React.useRef(null)

  // Focus moves into the drawer and returns to whatever opened it, so a
  // keyboard user is never dropped back at the top of the document.
  React.useEffect(() => {
    if (!open) return undefined
    openerRef.current = document.activeElement
    const node = drawerRef.current
    if (node !== null && typeof node.focus === 'function') node.focus()
    return () => {
      const opener = openerRef.current
      if (opener !== null && opener !== undefined && typeof opener.focus === 'function') opener.focus()
    }
  }, [open])

  React.useEffect(() => {
    if (!open) return undefined
    const onKey = (event) => {
      if (event.key === 'Escape') {
        onClose()
        return
      }
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
      const index = DOSSIER_TABS.findIndex((entry) => entry.id === tab)
      const next = DOSSIER_TABS[(index + (event.key === 'ArrowRight' ? 1 : DOSSIER_TABS.length - 1)) % DOSSIER_TABS.length]
      if (next !== undefined) {
        onTab(next.id)
        event.preventDefault()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose, tab, onTab])

  if (!open) return null
  const active = DOSSIER_TABS.find((entry) => entry.id === tab) || DOSSIER_TABS[0]

  return h(
    'div',
    { className: 'loom-drawer-scrim', onClick: onClose },
    h(
      'aside',
      { className: 'loom-drawer', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Loom dossier', tabIndex: -1, ref: drawerRef, onClick: (event) => event.stopPropagation() },
      h(
        'div',
        { className: 'loom-drawer-head' },
        h('b', { className: 'loom-drawer-title' }, 'DOSSIER'),
        h('span', { className: 'loom-spacer' }),
        h('button', { type: 'button', className: 'loom-btn is-ghost', onClick: onClose, 'aria-label': 'Close dossier' }, h(Icon, { name: 'close', size: 13 })),
      ),
      h(
        'div',
        { className: 'loom-tabs', role: 'tablist' },
        DOSSIER_TABS.map((entry) =>
          h(
            'button',
            {
              key: entry.id,
              type: 'button',
              role: 'tab',
              'aria-selected': entry.id === active.id,
              className: `loom-tab${entry.id === active.id ? ' is-active' : ''}`,
              onClick: () => onTab(entry.id),
            },
            h(Icon, { name: entry.icon, size: 12 }),
            entry.label,
          ),
        ),
      ),
      h(
        'div',
        { className: 'loom-drawer-body' },
        projectId === '' ? h(Empty, { title: 'No project', hint: 'Select or index a repository first.' }) : null,
        projectId !== '' && active.id === 'trace' ? h(TracePanel, { projectId, defaultFrom, onInspect }) : null,
        projectId !== '' && active.id === 'outline' ? h(OutlinePanel, { projectId, file, onInspect }) : null,
        projectId !== '' && active.id === 'schema' ? h(SchemaPanel, { projectId }) : null,
        projectId !== '' && active.id === 'adr' ? h(AdrPanel, { projectId }) : null,
        active.id === 'settings' ? h(SettingsPanel, { state, store }) : null,
        projectId !== '' && active.id === 'traces' ? h(TracesPanel, { projectId }) : null,
      ),
    ),
  )
}
