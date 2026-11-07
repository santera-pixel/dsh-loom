// Flow tab: how does execution get from A to B, and what does the graph hold?

const TRACE_MODES = ['calls', 'usage', 'data_flow', 'cross_service', 'topology', 'deploy', 'run', 'any']

function TraceView({ store, state }) {
  const [from, setFrom] = React.useState('')
  const [to, setTo] = React.useState('')
  const [mode, setMode] = React.useState('calls')
  const [depth, setDepth] = React.useState('6')
  const [direction, setDirection] = React.useState('out')
  const [request, setRequest] = React.useState(undefined)
  const projectId = activeProjectId(state)
  const { data, error, loading } = useAsync(
    () => (request === undefined ? Promise.resolve(undefined) : fetchTrace(projectId, request)),
    [projectId, request],
  )
  const run = (event) => {
    event.preventDefault()
    if (from.trim() === '' || to.trim() === '') return
    setRequest({ from: from.trim(), to: to.trim(), mode, depth: depth.trim() === '' ? undefined : depth.trim(), direction })
  }
  return h('div', { className: 'dsh-loom-body' },
    h('form', { className: 'dsh-loom-form', onSubmit: run },
      h('input', { className: 'dsh-loom-input', value: from, placeholder: 'From (qualified name or unique name)', onChange: (event) => setFrom(event.target.value) }),
      h('input', { className: 'dsh-loom-input', value: to, placeholder: 'To', onChange: (event) => setTo(event.target.value) }),
      h('select', { className: 'dsh-loom-input', value: mode, onChange: (event) => setMode(event.target.value) },
        TRACE_MODES.map((name) => h('option', { key: name, value: name }, name)),
      ),
      h('input', { className: 'dsh-loom-input', value: depth, placeholder: 'depth', onChange: (event) => setDepth(event.target.value) }),
      h('select', { className: 'dsh-loom-input', value: direction, onChange: (event) => setDirection(event.target.value) },
        h('option', { value: 'out' }, 'out'),
        h('option', { value: 'in' }, 'in'),
        h('option', { value: 'both' }, 'both'),
      ),
      h(Button, { primary: true, onClick: run }, 'Trace'),
    ),
    loading ? h(Spinner, { label: 'Tracing' }) : null,
    error ? h('div', { className: 'dsh-loom-error' }, error.message) : null,
    data && data.error ? h('div', { className: 'dsh-loom-error' }, data.error) : null,
    data && !data.error && data.paths && data.paths.length === 0
      ? h(Empty, { icon: 'route', title: 'No path', hint: 'Try direction “both”, a larger depth, or mode “any”.' })
      : null,
    data && data.paths && data.paths.length > 0
      ? h('div', { className: 'dsh-loom-list' },
        h('div', { className: 'dsh-loom-muted' }, `${data.paths.length} path(s)${data.truncated ? ' (truncated)' : ''}`),
        data.paths.map((path, index) => h('div', { key: index, className: 'dsh-loom-list-row' },
          path.nodes.map((node, step) => h('div', { key: node.id, className: 'dsh-loom-row' },
            h('span', { className: 'dsh-loom-muted' }, String(step + 1).padStart(2, ' ')),
            h(Badge, { tone: 'idle' }, node.label),
            h('span', null, node.qname),
            step > 0 && path.edges[step - 1] ? h('span', { className: 'dsh-loom-muted' }, ` —${path.edges[step - 1].type}→`) : null,
          )),
        )),
      )
      : null,
  )
}

function SchemaView({ store, state }) {
  const [text, setText] = React.useState('MATCH (n:Function) RETURN n.qname, n.file LIMIT 25')
  const [result, setResult] = React.useState(undefined)
  const [error, setError] = React.useState(undefined)
  const [busy, setBusy] = React.useState(false)
  const projectId = activeProjectId(state)
  const schema = state.detail && state.detail.schema ? state.detail.schema : undefined
  const stats = state.detail && state.detail.stats ? state.detail.stats : undefined
  const run = async (event) => {
    if (event) event.preventDefault()
    if (projectId === '' || text.trim() === '') return
    setBusy(true)
    setError(undefined)
    try {
      setResult(await runQuery(projectId, text, 200))
    } catch (failure) {
      setError(failure)
      setResult(undefined)
    } finally {
      setBusy(false)
    }
  }
  const byLabel = (stats && stats.byLabel) || {}
  const byType = (stats && stats.byType) || {}
  return h('div', { className: 'dsh-loom-body' },
    h('div', { className: 'dsh-loom-label' }, 'Read-only Cypher'),
    h('form', { className: 'dsh-loom-form', onSubmit: run },
      h('textarea', {
        className: 'dsh-loom-input dsh-loom-code-input',
        rows: 4,
        value: text,
        spellCheck: false,
        onChange: (event) => setText(event.target.value),
      }),
      h(Button, { primary: true, disabled: busy, onClick: run }, busy ? 'Running' : 'Run'),
    ),
    error ? h('div', { className: 'dsh-loom-error' }, error.message) : null,
    result
      ? h('div', null,
        h('div', { className: 'dsh-loom-muted' }, `${result.rowCount} row(s), ${result.matched} matched, ${result.took} ms${result.truncated ? ', truncated' : ''}`),
        h('div', { className: 'dsh-loom-table-wrap' },
          h('table', { className: 'dsh-loom-table' },
            h('thead', null, h('tr', null, result.columns.map((column) => h('th', { key: column }, column)))),
            h('tbody', null, result.rows.map((row, index) => h('tr', { key: index },
              row.map((cell, column) => h('td', { key: column }, cell === null ? '—' : String(cell))),
            ))),
          ),
        ),
      )
      : null,
    h('div', { className: 'dsh-loom-sep' }),
    h('div', { className: 'dsh-loom-label' }, 'Labels'),
    h('div', { className: 'dsh-loom-chips' },
      Object.entries(byLabel).sort((a, b) => b[1] - a[1]).map(([label, count]) =>
        h('span', { key: label, className: 'dsh-loom-chip' }, h('b', null, label), ` ${count}`)),
    ),
    h('div', { className: 'dsh-loom-label' }, 'Edge types'),
    h('div', { className: 'dsh-loom-chips' },
      Object.entries(byType).sort((a, b) => b[1] - a[1]).map(([type, count]) =>
        h('span', { key: type, className: 'dsh-loom-chip' }, h('b', null, type), ` ${count}`)),
    ),
    schema
      ? h('div', { className: 'dsh-loom-muted' }, `${schema.labels.length} labels, ${schema.edgeTypes.length} edge types, qualified names are ${schema.qualifiedName}`)
      : null,
  )
}
