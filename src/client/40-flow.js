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
  const paths = data && data.paths ? data.paths : []
  return h('div', { className: 'dsh-loom-body' },
    h(PageHead, {
      eyebrow: 'How it gets there',
      title: 'Trace',
      meta: 'Follow call, usage or data edges from one symbol to another, up to the depth you allow.',
      actions: request === undefined ? null : h(Badge, { tone: 'idle' }, `${request.mode} · depth ${request.depth || '6'} · ${request.direction}`),
    }),
    h(Section, { title: 'Path', meta: 'pick both ends' },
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
    ),
    loading ? h(Skeleton, { rows: 5 }) : null,
    error ? h('div', { className: 'dsh-loom-error' }, error.message) : null,
    data && data.error ? h('div', { className: 'dsh-loom-error' }, data.error) : null,
    h(Section, { title: 'Paths', meta: request === undefined ? 'not traced yet' : `${paths.length} path(s)${data && data.truncated ? ' (truncated)' : ''}` },
      request === undefined
        ? h(StateBlock, {
          icon: 'route',
          title: 'Nothing traced yet',
          hint: 'Two qualified names are enough. Try a handler and the helper it ends in.',
        })
        : paths.length === 0
          ? h(StateBlock, {
            icon: 'route',
            title: 'No path',
            hint: 'Try direction “both”, a larger depth, or mode “any”.',
          })
          : h('div', { className: 'dsh-loom-list' },
            paths.map((path, index) => h('div', { key: index, className: 'dsh-loom-list-row dsh-loom-route' },
              path.nodes.map((node, step) => h('div', { key: node.id, className: 'dsh-loom-row' },
                h('span', { className: 'dsh-loom-mono' }, String(step + 1).padStart(2, ' ')),
                h(Badge, { tone: 'idle' }, node.label),
                h('span', null, node.qname),
                step > 0 && path.edges[step - 1] ? h('span', { className: 'dsh-loom-muted' }, ` ${path.edges[step - 1].type} →`) : null,
              )),
            )),
          ),
    ),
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
    h(PageHead, {
      eyebrow: 'Ask the graph',
      title: 'Schema',
      meta: 'Read-only openCypher over the indexed nodes and edges; results are capped so a typo cannot lock the panel.',
      actions: schema ? h(Badge, { tone: 'idle' }, `${schema.labels.length} labels · ${schema.edgeTypes.length} edge types`) : null,
    }),
    h(Split, {
      resizable: true,
      children: [
        h(Section, { title: 'Read-only Cypher' },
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
            ? h('div', { className: 'dsh-loom-stack' },
              h('div', { className: 'dsh-loom-muted' }, `${result.rowCount} row(s), ${result.matched} matched, ${result.took} ms${result.truncated ? ', truncated' : ''}`),
              h('div', { className: 'dsh-loom-table-wrap' },
                h('table', { className: 'dsh-loom-table' },
                  h('thead', null, h('tr', null, result.columns.map((column) => h('th', { key: column }, column)))),
                  h('tbody', null, result.rows.map((row, index) => h('tr', { key: index },
                    row.map((cell, column) => h('td', { key: column }, cell === null ? 'none' : String(cell))),
                  ))),
                ),
              ),
            )
            : h('div', { className: 'dsh-loom-muted' }, 'Run the query to see rows; the table is capped at 200.'),
        ),
      ],
      aside: [
        h(Section, { title: 'Node labels', meta: `${Object.keys(byLabel).length}` },
          h('div', { className: 'dsh-loom-chips' },
            Object.entries(byLabel).sort((a, b) => b[1] - a[1]).map(([label, count]) =>
              h('span', { key: label, className: 'dsh-loom-chip' }, h('b', null, label), ` ${count}`)),
          ),
        ),
        h(Section, { title: 'Edge types', meta: `${Object.keys(byType).length}` },
          h('div', { className: 'dsh-loom-chips' },
            Object.entries(byType).sort((a, b) => b[1] - a[1]).map(([type, count]) =>
              h('span', { key: type, className: 'dsh-loom-chip' }, h('b', null, type), ` ${count}`)),
          ),
        ),
        schema
          ? h('p', { className: 'dsh-loom-prose' },
            `${schema.labels.length} labels, ${schema.edgeTypes.length} edge types. Qualified names are ${schema.qualifiedName}.`)
          : null,
      ],
    }),
  )
}
