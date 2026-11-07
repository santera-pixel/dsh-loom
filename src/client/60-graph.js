// Graph tab: the whole index at a glance. Layout is computed once per slice
// with a small deterministic force simulation — no animation loop, no layout
// thrash while the user pans or selects.

const GRAPH_LABEL_COLORS = {
  Class: 'var(--dsw-alias-state-success-primary)',
  Interface: 'var(--dsw-alias-state-success-primary)',
  Function: 'var(--dsw-alias-brand-primary)',
  Method: 'var(--dsw-alias-brand-primary)',
  File: 'var(--dsw-alias-label-secondary)',
  Folder: 'var(--dsw-alias-state-idle-primary)',
  Route: 'var(--dsw-alias-state-warn-primary)',
  Package: 'var(--dsw-alias-state-warn-primary)',
}

function colorOf(node) {
  return GRAPH_LABEL_COLORS[node.label] || 'var(--dsw-alias-label-secondary)'
}

function layoutGraph(nodes, edges, width, height) {
  const count = nodes.length
  const positions = new Map()
  if (count === 0) return positions
  const radius = Math.min(width, height) * 0.4
  const centreX = width / 2
  const centreY = height / 2
  nodes.forEach((node, index) => {
    const angle = (index / count) * Math.PI * 2
    positions.set(node.id, {
      x: centreX + Math.cos(angle) * radius,
      y: centreY + Math.sin(angle) * radius,
      vx: 0,
      vy: 0,
    })
  })
  // Degree-weighted springs: dense hubs pull their neighbours in, leaves drift out.
  const degree = new Map()
  for (const edge of edges) {
    degree.set(edge.from, (degree.get(edge.from) || 0) + 1)
    degree.set(edge.to, (degree.get(edge.to) || 0) + 1)
  }
  const iterations = count > 250 ? 40 : 90
  for (let step = 0; step < iterations; step += 1) {
    const k = 1 - step / iterations
    // Repulsion, sampled so a 400-node slice stays responsive.
    const stride = count > 160 ? 3 : 1
    for (let i = 0; i < count; i += 1) {
      const a = nodes[i]
      const pa = positions.get(a.id)
      for (let j = i + stride; j < count; j += stride) {
        const b = nodes[j]
        const pb = positions.get(b.id)
        const dx = pa.x - pb.x
        const dy = pa.y - pb.y
        const distance = Math.sqrt(dx * dx + dy * dy) || 0.01
        if (distance > radius) continue
        const push = (k * 900) / (distance * distance)
        pa.x += (dx / distance) * push
        pa.y += (dy / distance) * push
        pb.x -= (dx / distance) * push
        pb.y -= (dy / distance) * push
      }
    }
    // Attraction along edges.
    for (const edge of edges) {
      const pa = positions.get(edge.from)
      const pb = positions.get(edge.to)
      if (!pa || !pb) continue
      const dx = pb.x - pa.x
      const dy = pb.y - pa.y
      const distance = Math.sqrt(dx * dx + dy * dy) || 0.01
      const target = 70 + 40 / (1 + (degree.get(edge.from) || 0))
      const pull = (distance - target) * 0.02 * k
      pa.x += (dx / distance) * pull
      pa.y += (dy / distance) * pull
      pb.x -= (dx / distance) * pull
      pb.y -= (dy / distance) * pull
    }
    // Soft wall so nodes stay inside the viewport.
    for (const node of nodes) {
      const point = positions.get(node.id)
      point.x = Math.min(width - 24, Math.max(24, point.x))
      point.y = Math.min(height - 24, Math.max(24, point.y))
    }
  }
  return positions
}

function GraphCanvas({ graph, width, height, selected, onSelect }) {
  const nodes = graph.nodes
  const byId = React.useMemo(() => {
    const map = new Map()
    for (const node of nodes) map.set(node.id, node)
    return map
  }, [graph])
  const positions = React.useMemo(() => layoutGraph(nodes, graph.edges, width, height), [graph, width, height])
  const neighbours = React.useMemo(() => {
    if (selected === undefined) return undefined
    const set = new Set([selected])
    for (const edge of graph.edges) {
      if (edge.from === selected) set.add(edge.to)
      if (edge.to === selected) set.add(edge.from)
    }
    return set
  }, [graph, selected])
  return h('svg', {
    className: 'dsh-loom-svg',
    viewBox: `0 0 ${width} ${height}`,
    role: 'img',
    'aria-label': 'Codebase graph',
  },
    h('g', null, graph.edges.map((edge) => {
      const a = positions.get(edge.from)
      const b = positions.get(edge.to)
      if (!a || !b) return null
      const dim = neighbours !== undefined && !(neighbours.has(edge.from) && neighbours.has(edge.to))
      return h('line', {
        key: edge.id,
        x1: a.x, y1: a.y, x2: b.x, y2: b.y,
        stroke: 'var(--dsw-alias-border-l2)',
        strokeWidth: 1,
        opacity: dim ? 0.15 : 0.5,
      })
    })),
    h('g', null, nodes.map((node) => {
      const point = positions.get(node.id)
      if (!point) return null
      const isSelected = selected === node.id
      const dim = neighbours !== undefined && !neighbours.has(node.id)
      const radius = isSelected ? 7 : node.label === 'File' ? 3.5 : 5
      return h('g', { key: node.id, onClick: () => onSelect(isSelected ? undefined : node.id), style: { cursor: 'pointer' } },
        h('circle', {
          cx: point.x, cy: point.y, r: radius,
          fill: isSelected ? 'var(--dsw-alias-brand-primary)' : colorOf(node),
          stroke: isSelected ? 'var(--dsw-alias-label-primary)' : 'none',
          strokeWidth: isSelected ? 2 : 0,
          opacity: dim ? 0.2 : 0.95,
        }),
        h('title', null, `${node.qname}\n${node.label}${node.file ? ` · ${node.file}:${node.line}` : ''}`),
      )
    })),
  )
}

function GraphView({ store, state }) {
  const [limit, setLimit] = React.useState('400')
  const [label, setLabel] = React.useState('')
  const graph = state.graph && state.graph.graph ? state.graph.graph : state.graph
  const [selected, setSelected] = React.useState(undefined)
  const projectId = activeProjectId(state)
  React.useEffect(() => { setSelected(undefined) }, [projectId])
  const reload = () => {
    const projectIdLocal = activeProjectId(state)
    if (projectIdLocal === '') return
    void store.loadGraph({ limit: Number(limit) || 400, label: label.trim() || undefined })
  }
  const node = selected !== undefined && graph ? graph.nodes.find((entry) => entry.id === selected) : undefined
  return h('div', { className: 'dsh-loom-body' },
    h('div', { className: 'dsh-loom-form' },
      h('input', { className: 'dsh-loom-input', value: limit, placeholder: 'max nodes', onChange: (event) => setLimit(event.target.value) }),
      h('input', { className: 'dsh-loom-input', value: label, placeholder: 'label (Function, Class, …)', onChange: (event) => setLabel(event.target.value) }),
      h(Button, { onClick: reload }, 'Load slice'),
    ),
    !graph || !graph.nodes || graph.nodes.length === 0
      ? h(Empty, { icon: 'graph', title: 'Nothing to draw', hint: 'Index a project, then load a slice.' })
      : h('div', null,
        h('div', { className: 'dsh-loom-muted' }, `${count(graph.nodes.length)} nodes · ${count(graph.edges.length)} edges${graph.truncated ? ' · truncated' : ''}`),
        h(GraphCanvas, { graph, width: 900, height: 520, selected, onSelect: setSelected }),
        node
          ? h('div', { className: 'dsh-loom-card' },
            h('div', { className: 'dsh-loom-card-name' }, node.name),
            h('div', { className: 'dsh-loom-muted' }, `${node.label} · ${node.qname}`),
            h('div', { className: 'dsh-loom-muted' }, `${node.file || '(no file)'}:${node.line || 0}`),
            node.props && Object.keys(node.props).length > 0
              ? h('div', { className: 'dsh-loom-muted' }, Object.entries(node.props).map(([key, value]) => `${key}=${String(value)}`).join(' · '))
              : null,
          )
          : null,
      ),
  )
}
