// Loom client — the instruments. Every card on the board is one of these.

function Panel({ title, count: total, hint, accent, actions, children, tight, flush, className }) {
  return h(
    'div',
    { className: cx('loom-panel', className), style: accent ? { '--accent': accent } : undefined },
    h(
      'div',
      { className: 'loom-panel-head' },
      h('i', { className: 'loom-sq', style: accent ? { '--accent': accent } : undefined }),
      h('b', { title: hint }, title),
      total !== undefined && total !== null
        ? h('span', { className: 'loom-count', title: hint, 'aria-label': hint ? `${count(total)} — ${hint}` : undefined }, count(total))
        : null,
      actions || null,
    ),
    h('div', { className: cx('loom-panel-body', tight && 'tight', flush && 'flush') }, children),
  )
}

function Kpi({ label, value, note, tone, hint }) {
  return h(
    'div',
    { className: cx('loom-kpi', tone && `is-${tone}`), title: hint },
    h('b', null, value),
    h('span', null, label),
    note ? h('em', null, note) : null,
  )
}

/** A sparkline made from whatever series the caller has; no invented data. */
function Spark({ values, tone }) {
  const series = Array.isArray(values) && values.length > 0 ? values : [1]
  const peak = Math.max(...series, 1)
  return h(
    'div',
    { className: 'loom-spark', 'aria-hidden': 'true' },
    series.map((value, index) =>
      h('i', {
        key: index,
        style: {
          height: `${Math.max(6, Math.round((Math.max(0, Number(value) || 0) / peak) * 100))}%`,
          background: tone === 'cyan' ? 'linear-gradient(180deg,#22d3ee,rgba(34,211,238,.15))' : undefined,
        },
      }),
    ),
  )
}

function Meter({ value, max, tone }) {
  const ratio = Math.max(0, Math.min(1, (Number(value) || 0) / Math.max(1, Number(max) || 1)))
  return h('div', { className: 'loom-meter' }, h('i', { style: { width: `${Math.round(ratio * 100)}%`, background: tone === 'magenta' ? 'var(--magenta)' : undefined } }))
}

function Row({ children, onClick, selected, title }) {
  const interactive = typeof onClick === 'function'
  return h(
    interactive ? 'div' : 'div',
    {
      className: cx('loom-line', selected && 'is-selected'),
      role: interactive ? 'button' : undefined,
      tabIndex: interactive ? 0 : undefined,
      title,
      onClick,
      onKeyDown: interactive
        ? (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              onClick(event)
            }
          }
        : undefined,
    },
    children,
  )
}

function Empty({ title, hint, action }) {
  return h(
    'div',
    { className: 'loom-empty' },
    h('b', null, title),
    hint ? h('span', null, hint) : null,
    action || null,
  )
}

function ErrorNote({ children }) {
  return h('div', { className: 'loom-error', role: 'alert' }, String(children))
}

/** A constellation of the sphere's own points, flattened — one honest picture of the graph. */
function MiniMap({ data, accent, height }) {
  const box = height || 86
  const points = []
  const stride = Math.max(1, Math.floor((data ? data.count : 0) / 160))
  for (let index = 0; data && index < data.count; index += stride) {
    points.push({
      x: 50 + data.positions[index * 3] * 42,
      y: 50 + data.positions[index * 3 + 1] * 42,
      hot: data.kinds[index] > 0.45,
      radius: 0.5 + (index % 5) * 0.16,
    })
  }
  return h(
    'svg',
    { className: 'loom-map', viewBox: '0 0 100 100', preserveAspectRatio: 'xMidYMid meet', style: { height: `${box}px`, width: '100%' }, 'aria-hidden': 'true' },
    points.length === 0
      ? h('text', { x: 50, y: 52, textAnchor: 'middle', fill: '#3d4553', fontSize: 5 }, 'no graph yet')
      : points.map((point, index) =>
          h('circle', {
            key: index,
            cx: point.x.toFixed(2),
            cy: point.y.toFixed(2),
            r: point.radius.toFixed(2),
            fill: point.hot ? accent || '#ff2d95' : '#7c8798',
            opacity: point.hot ? 0.95 : 0.5,
          }),
        ),
  )
}

/** Label mix as a rose: the top five labels, each a spoke. */
function Rose({ entries, accent }) {
  const items = (entries || []).slice(0, 5)
  const peak = items.length > 0 ? Math.max(...items.map((item) => item[1]), 1) : 1
  const total = items.reduce((sum, item) => sum + item[1], 0) || 1
  return h(
    'div',
    { className: 'loom-rose' },
    items.length === 0
      ? h('span', { className: 'loom-muted' }, 'no symbols yet')
      : items.map(([label, value]) => {
          const width = Math.max(2, Math.round((value / peak) * 100))
          return h(
            'div',
            { key: label, className: 'loom-rose-row' },
            h('span', { className: 'loom-rose-label' }, label),
            h('span', { className: 'loom-rose-bar', style: { width: `${width}%`, background: accent || 'var(--cyan)' } }),
            h('b', { className: 'loom-mono' }, count(value)),
            h('em', { className: 'loom-mono' }, `${Math.round((value / total) * 100)}%`),
          )
        }),
  )
}

function ProgressLines({ project, run }) {
  const steps = [
    { key: 'walk', label: 'Walk', done: (project.files || 0) > 0, note: `${count(project.files)} files` },
    { key: 'extract', label: 'Extract', done: (project.nodes || 0) > 0, note: `${count(project.nodes)} nodes` },
    { key: 'resolve', label: 'Resolve', done: (project.edges || 0) > 0, note: `${count(project.edges)} edges` },
    {
      key: 'persist',
      label: 'Persist',
      done: project.status === 'idle' && (project.lastIndexedAt || 0) > 0,
      note: project.status === 'idle' ? ago(project.lastIndexedAt) : project.status,
    },
  ]
  return h(
    'div',
    { className: 'loom-col', style: { gap: '5px' } },
    steps.map((step) =>
      h(
        'div',
        { key: step.key, className: 'loom-step' },
        h('i', { className: cx('loom-check', step.done && 'is-done') }, step.done ? '✓' : '·'),
        h('span', null, step.label),
        h('em', { className: 'loom-mono' }, step.note),
      ),
    ),
    run && run.phase && run.phase !== 'done'
      ? h('div', { className: 'loom-col', style: { gap: '4px', marginTop: '2px' } },
          h('div', { className: 'loom-row' }, h('span', { className: 'loom-label' }, run.phase), h('span', { className: 'loom-spacer' }), h('span', { className: 'loom-mono loom-muted' }, `${count(run.files || 0)} seen`)),
          h(Meter, { value: run.files || 0, max: project.files || 1, tone: 'magenta' }))
      : null,
  )
}

/** Search + snippet. A terminal that answers, not a form that submits. */
function TerminalPanel({ projectId, onInspect, selected }) {
  const inputRef = React.useRef(null)
  const [rows, setRows] = React.useState([])
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState('')
  const [snippet, setSnippet] = React.useState(null)
  const [query, setQuery] = React.useState('')

  const run = async (text) => {
    const term = String(text === undefined ? (inputRef.current ? inputRef.current.value : query) : text).trim()
    if (projectId === '' || term === '') return
    setQuery(term)
    setBusy(true)
    setError('')
    try {
      const payload = await fetchSearch(projectId, term, 12)
      setRows(Array.isArray(payload.results) ? payload.results : [])
      if ((payload.results || []).length === 0) setError(`no match for “${term}”`)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setBusy(false)
    }
  }

  const open = async (row) => {
    if (onInspect) onInspect(row)
    try {
      const payload = await fetchSnippet(projectId, row.id, 6)
      setSnippet(payload)
    } catch {
      setSnippet(null)
    }
  }

  return h(
    Panel,
    {
      title: 'Terminal',
      hint: 'Search the graph from the board. Enter runs the query; click a row to read its source.',
      accent: 'var(--cyan)',
      count: rows.length > 0 ? rows.length : undefined,
      flush: true,
      children: h(
        'div',
        { className: 'loom-col', style: { gap: '0' } },
        h(
          'div',
          { className: 'loom-row', style: { padding: '8px 10px', borderBottom: '1px solid var(--line)' } },
          h('span', { className: 'loom-prompt' }, '›'),
          h('input', {
            className: 'loom-input',
            ref: inputRef,
            style: { height: '22px', border: '0', background: 'transparent', padding: '0 4px' },
            placeholder: 'Search symbols and files…',
            onKeyDown: (event) => {
              if (event.key === 'Enter') run(event.currentTarget.value)
            },
            'aria-label': 'Search symbols',
          }),
          h(Button, { kind: 'ghost', onClick: () => run(), disabled: busy }, busy ? '…' : 'Run'),
        ),
        error !== '' ? h('div', { className: 'loom-field-error', style: { padding: '6px 10px' } }, error) : null,
        rows.length > 0
          ? h(
              'div',
              { className: 'loom-scroll', style: { maxHeight: '132px' } },
              rows.slice(0, 8).map((row) =>
                h(
                  Row,
                  { key: row.id, onClick: () => open(row), selected: selected === row.id, title: row.id },
                  h('i', { className: 'loom-kind', style: { '--accent': kindColour(row.label) } }, (row.label || '?')[0]),
                  h('span', { className: 'loom-trunc loom-mono' }, row.name),
                  h('span', { className: 'loom-spacer' }),
                  h('em', { className: 'loom-mono loom-muted loom-trunc', style: { maxWidth: '120px' } }, shortFile(row.file)),
                ),
              ),
            )
          : null,
        snippet && snippet.code
          ? h('pre', { className: 'loom-code' }, snippet.code)
          : null,
      ),
    },
  )
}

/** The decision record, edited in place. */
function AdrPanel({ projectId }) {
  const loaded = useAsync(() => fetchAdr(projectId), [projectId])
  const [sections, setSections] = React.useState(null)
  const [saving, setSaving] = React.useState(false)
  const [note, setNote] = React.useState('')
  const record = sections !== null ? sections : loaded.data && loaded.data.adr ? loaded.data.adr.sections || {} : {}
  const saved = loaded.data && loaded.data.adr ? loaded.data.adr : null

  const save = async () => {
    setSaving(true)
    try {
      await saveAdr(projectId, record, note)
      setNote('')
      setSections(null)
    } catch (error) {
      console.error('[dsh-loom] adr save failed', error)
    } finally {
      setSaving(false)
    }
  }

  return h(
    Panel,
    {
      title: 'Decision record',
      accent: 'var(--violet)',
      actions: h(Button, { kind: 'ghost', onClick: save, disabled: saving || projectId === '' }, saving ? 'saving…' : 'Save'),
      children:
        projectId === ''
          ? h(Empty, { title: 'No project selected', hint: 'Pick a project to read its record.' })
          : h(
              'div',
              { className: 'loom-col', style: { gap: '7px' } },
              h('div', { className: 'loom-field' }, h(Label, null, 'Decision'), h('input', { className: 'loom-input', value: record.decision || '', placeholder: 'What was decided', onChange: (event) => setSections({ ...record, decision: event.target.value }) })),
              h('div', { className: 'loom-field' }, h(Label, null, 'Why'), h('textarea', { className: 'loom-input', rows: 3, value: record.context || '', placeholder: 'The constraint that made this the right call', onChange: (event) => setSections({ ...record, context: event.target.value }) })),
              h('div', { className: 'loom-row' },
                h('input', { className: 'loom-input', placeholder: 'Note for the history', value: note, onChange: (event) => setNote(event.target.value) }),
                saved && saved.updatedAt ? h('span', { className: 'loom-mono loom-muted', style: { whiteSpace: 'nowrap' } }, ago(Date.parse(saved.updatedAt) || 0)) : null),
            ),
    },
  )
}

const KIND_COLOURS = { Function: '#ff2d95', Method: '#ff2d95', File: '#22d3ee', Folder: '#22d3ee', Class: '#a3e635', Interface: '#a78bfa', Type: '#a78bfa', Module: '#f59e0b', Route: '#34d399', Variable: '#94a3b8' }

function kindColour(label) {
  return KIND_COLOURS[label] || '#94a3b8'
}

function shortFile(file) {
  const text = String(file || '')
  const parts = text.split('/')
  // Two segments keep rows scannable; the full path is on the row's title.
  // No leading ellipsis: at 10px it renders like "../preview/react.js".
  return parts.length > 2 ? parts.slice(-2).join('/') : text
}
