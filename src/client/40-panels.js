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

/**
 * A sparkline made from whatever series the caller has; no invented data.
 *
 * The bars are magnitude, not category, so they wear the one accent from the
 * stylesheet. `tone` is accepted for call-site compatibility and deliberately
 * ignored: two hues here would encode nothing a reader could name.
 */
function Spark({ values }) {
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
        },
      }),
    ),
  )
}

/** A single-value bar. Same rule as Spark: magnitude wears the accent. */
function Meter({ value, max }) {
  const ratio = Math.max(0, Math.min(1, (Number(value) || 0) / Math.max(1, Number(max) || 1)))
  return h('div', { className: 'loom-meter' }, h('i', { style: { width: `${Math.round(ratio * 100)}%` } }))
}

/**
 * The ring a keyboard user needs. The stylesheet rings buttons and the sphere
 * canvas but not rows, and it belongs to another writer, so the ring is applied
 * here as an inline style on focus.
 */
const ROW_FOCUS_RING = '2px solid var(--accent-hi)'

/**
 * One line of data. When it names something the reader can open, it is a
 * button: pointer, Enter and Space all land in the same place, and focus is
 * visible. `label` is the accessible name for rows whose visible text is
 * truncated; `title` carries the full value for a hover.
 */
function Row({ children, onClick, selected, title, label }) {
  const interactive = typeof onClick === 'function'
  const [focused, setFocused] = React.useState(false)
  return h(
    'div',
    {
      className: cx('loom-line', selected && 'is-selected'),
      role: interactive ? 'button' : undefined,
      tabIndex: interactive ? 0 : undefined,
      title,
      'aria-label': interactive ? label : undefined,
      'aria-current': selected ? 'true' : undefined,
      onClick: interactive ? onClick : undefined,
      onKeyDown: interactive
        ? (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              onClick(event)
            }
          }
        : undefined,
      onFocus: interactive ? () => setFocused(true) : undefined,
      onBlur: interactive ? () => setFocused(false) : undefined,
      style: interactive && focused ? { outline: ROW_FOCUS_RING, outlineOffset: '1px', borderRadius: '2px' } : undefined,
    },
    children,
  )
}

/** A panel waiting on the host says what it is waiting for, not just an ellipsis. */
function Loading({ title, hint }) {
  return h(
    'div',
    { className: 'loom-empty', role: 'status' },
    h('b', null, title),
    hint ? h('span', null, hint) : null,
  )
}

/**
 * A name inside a line of prose that opens something. It is a real button, so
 * it takes focus and Enter, and it stops the click from also firing the row it
 * sits in. Underline is always on: a link that only looks like a link on hover
 * is invisible to anyone who never hovers.
 */
function Link({ children, onClick, title, label }) {
  const [hover, setHover] = React.useState(false)
  const [focused, setFocused] = React.useState(false)
  return h(
    'button',
    {
      type: 'button',
      className: 'loom-link',
      title,
      'aria-label': label,
      onClick: (event) => {
        event.stopPropagation()
        onClick(event)
      },
      onMouseEnter: () => setHover(true),
      onMouseLeave: () => setHover(false),
      onFocus: () => setFocused(true),
      onBlur: () => setFocused(false),
      style: {
        appearance: 'none',
        background: 'transparent',
        border: 0,
        padding: 0,
        margin: 0,
        font: 'inherit',
    color: hover ? 'var(--ink-1)' : 'var(--accent)',
        cursor: 'pointer',
        textAlign: 'left',
        minWidth: 0,
        maxWidth: '100%',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
        textDecoration: hover ? 'underline' : 'underline dotted',
        textUnderlineOffset: '2px',
        outline: focused ? ROW_FOCUS_RING : 'none',
        outlineOffset: '2px',
        borderRadius: '2px',
      },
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
        ? h('text', { x: 50, y: 52, textAnchor: 'middle', fill: 'var(--ink-3)', fontSize: 5 }, 'no graph yet')
      : points.map((point, index) =>
          h('circle', {
            key: index,
            cx: point.x.toFixed(2),
            cy: point.y.toFixed(2),
            r: point.radius.toFixed(2),
        fill: point.hot ? accent || 'var(--accent)' : 'var(--ink-4)',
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
            h('span', { className: 'loom-rose-bar', style: { width: `${width}%`, background: accent || 'var(--accent)' } }),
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
function TerminalPanel({ projectId, onInspect, onOpenFile, selected }) {
  const inputRef = React.useRef(null)
  const [rows, setRows] = React.useState([])
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState('')
  const [snippet, setSnippet] = React.useState(null)
  const [query, setQuery] = React.useState('')
  const [ran, setRan] = React.useState(false)

  const run = async (text) => {
    const term = String(text === undefined ? (inputRef.current ? inputRef.current.value : query) : text).trim()
    if (projectId === '' || term === '') return
    setQuery(term)
    setBusy(true)
    setError('')
    setSnippet(null)
    try {
      const payload = await fetchSearch(projectId, term, 12)
      setRows(Array.isArray(payload.results) ? payload.results : [])
      setRan(true)
    } catch (failure) {
      setRows([])
      setRan(true)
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
    } catch (failure) {
      setSnippet({ error: failure instanceof Error ? failure.message : String(failure) })
    }
  }

  // The host answers with `text`; older fixtures and the gui suite use `code`.
  const body = snippet !== null ? snippet.text || snippet.code || '' : ''
  const empty = ran && !busy && error === '' && rows.length === 0

  return h(
    Panel,
    {
      title: 'Terminal',
      hint: 'Search the graph from the board. Enter runs the query; click a row to read its source.',
    accent: 'var(--accent)',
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
        error !== ''
          ? h(
              'div',
              { className: 'loom-field-error', style: { padding: '6px 10px' } },
              h('b', null, 'Search failed. '),
              `${error} Check that the project is still indexed, then run the query again.`,
            )
          : null,
        empty
          ? h(
              'div',
              { style: { padding: '2px 10px 8px' } },
              h(Empty, {
                title: `No symbol matches “${query}”`,
                hint: 'Search matches names and paths. Try a shorter fragment, or open the Dossier and query the graph directly.',
                action: h(Button, { kind: 'ghost', onClick: () => run('') }, 'Clear'),
              }),
            )
          : null,
        rows.length > 0
          ? h(
              'div',
              { className: 'loom-scroll', style: { maxHeight: '132px' } },
              rows.slice(0, 8).map((row) =>
                h(
                  Row,
                  {
                    key: row.id,
                    onClick: () => open(row),
                    selected: selected === row.id,
                    title: `${row.id}${row.file ? ` · ${row.file}${row.line ? `:${row.line}` : ''}` : ''}`,
                    label: `${row.label || 'symbol'} ${row.name}${row.file ? ` in ${row.file}` : ''}`,
                  },
                  h('i', { className: 'loom-kind', style: { '--accent': kindColour(row.label) } }, (row.label || '?')[0]),
                  h('span', { className: 'loom-trunc loom-mono' }, row.name),
                  h('span', { className: 'loom-spacer' }),
                  h('em', { className: 'loom-mono loom-muted loom-trunc', style: { maxWidth: '120px' } }, shortFile(row.file)),
                ),
              ),
            )
          : null,
        snippet !== null && snippet.error
          ? h('div', { className: 'loom-field-error', style: { padding: '6px 10px' } }, `Source could not be read: ${snippet.error}. The symbol may sit in a file the last run skipped.`)
          : null,
        body !== ''
          ? h(
              React.Fragment,
              null,
              h(
                'div',
                { className: 'loom-row', style: { padding: '4px 10px', borderTop: '1px solid var(--line)' } },
            h('span', { className: 'loom-mono loom-muted loom-trunc', style: { fontSize: '10px' } }, snippet.file || ''),
                h('span', { className: 'loom-spacer' }),
                snippet.file && onOpenFile
                  ? h(Button, { kind: 'ghost', icon: 'tree', onClick: () => onOpenFile(snippet.file) }, 'Outline')
                  : null,
                h(CopyButton, { text: body, label: 'source', title: 'Copy this source' }),
              ),
              h('pre', { className: 'loom-code' }, body),
            )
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
  const [failure, setFailure] = React.useState('')
  const [savedAt, setSavedAt] = React.useState(0)
  const record = sections !== null ? sections : loaded.data && loaded.data.adr ? loaded.data.adr.sections || {} : {}
  const saved = loaded.data && loaded.data.adr ? loaded.data.adr : null

  const save = async () => {
    setSaving(true)
    setFailure('')
    try {
      await saveAdr(projectId, record, note)
      setNote('')
      setSections(null)
      setSavedAt(Date.now())
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error))
    } finally {
      setSaving(false)
    }
  }

  return h(
    Panel,
    {
      title: 'Decision record',
    accent: 'var(--accent)',
      actions: h(Button, { kind: 'ghost', onClick: save, disabled: saving || projectId === '' }, saving ? 'saving…' : 'Save'),
      children:
        projectId === ''
          ? h(Empty, { title: 'No project selected', hint: 'Pick a project to read its record.' })
          : h(
              'div',
              { className: 'loom-col', style: { gap: '7px' } },
              loaded.loading && sections === null
                ? h(Loading, { title: 'Reading the record', hint: 'The host returns the stored decision for this project.' })
                : null,
              loaded.error
                ? h(ErrorNote, null, `The record could not be read: ${loaded.error.message || loaded.error}. Save will overwrite it, so check the store first.`)
                : null,
              failure !== ''
                ? h(ErrorNote, null, `The record was not saved: ${failure}. Nothing was written; try Save again.`)
                : null,
      savedAt > 0 ? h('span', { className: 'loom-mono', style: { fontSize: '10px', color: 'var(--success)' } }, 'saved') : null,
              h('div', { className: 'loom-field' }, h(Label, null, 'Decision'), h('input', { className: 'loom-input', value: record.decision || '', placeholder: 'What was decided', onChange: (event) => setSections({ ...record, decision: event.target.value }) })),
              h('div', { className: 'loom-field' }, h(Label, null, 'Why'), h('textarea', { className: 'loom-input', rows: 3, value: record.context || '', placeholder: 'The constraint that made this the right call', onChange: (event) => setSections({ ...record, context: event.target.value }) })),
              h('div', { className: 'loom-row' },
                h('input', { className: 'loom-input', placeholder: 'Note for the history', value: note, onChange: (event) => setNote(event.target.value) }),
                saved && saved.updatedAt ? h('span', { className: 'loom-mono loom-muted', style: { whiteSpace: 'nowrap' } }, ago(Date.parse(saved.updatedAt) || 0)) : null),
            ),
    },
  )
}

// Kind colour is reinforcement, never the only carrier: every call site also
// prints the label's first letter and the label text itself. The set is the
// one palette in 05-tokens.js, so the sphere, the tables and the dossier agree.
function kindColour(label) {
  return KINDS[label] || KINDS.Variable
}

function shortFile(file) {
  const text = String(file || '')
  const parts = text.split('/')
  // Two segments keep rows scannable; the full path is on the row's title.
  // No leading ellipsis: at 10px it renders like "../preview/react.js".
  return parts.length > 2 ? parts.slice(-2).join('/') : text
}
