// Graph tab: the whole index at a glance.
//
// The force layout runs once per slice — deterministic, no animation loop — and
// a 2D canvas camera does the exploring: drag to pan, wheel to zoom at the
// cursor, click to inspect. One canvas keeps a 400-node slice cheap where one
// SVG element per node does not. If a platform has no 2D context the view falls
// back to a static SVG so the tab still shows the shape of the graph.

const GRAPH_LABEL_TOKENS = {
  Class: '--dsw-alias-state-success-primary',
  Interface: '--dsw-alias-state-success-primary',
  Enum: '--dsw-alias-state-success-primary',
  Function: '--dsw-alias-brand-primary',
  Method: '--dsw-alias-brand-primary',
  File: '--dsw-alias-label-secondary',
  Folder: '--dsw-alias-state-idle-primary',
  Section: '--dsw-alias-state-idle-primary',
  Route: '--dsw-alias-state-warn-primary',
  Package: '--dsw-alias-state-warn-primary',
  Module: '--dsw-alias-state-warn-primary',
  Resource: '--dsw-alias-state-warn-primary',
  Process: '--dsw-alias-state-warn-primary',
  Project: '--dsw-alias-label-primary',
}
const GRAPH_DEFAULT_TOKEN = '--dsw-alias-label-secondary'
const GRAPH_TOKENS = Array.from(new Set([
  ...Object.values(GRAPH_LABEL_TOKENS),
  GRAPH_DEFAULT_TOKEN,
  '--dsw-alias-brand-primary',
  '--dsw-alias-border-l2',
  '--dsw-alias-label-primary',
]))
const GRAPH_MIN_ZOOM = 0.12
const GRAPH_MAX_ZOOM = 8

/** Screen radius of a node; grows with the square root of the zoom, then clamps. */
function graphRadius(node, zoom) {
  const base = node.label === 'File' ? 3.2 : node.label === 'Project' ? 7 : node.label === 'Folder' ? 5.5 : 4.6
  return Math.max(2.5, Math.min(14, base * Math.sqrt(Math.max(GRAPH_MIN_ZOOM, zoom))))
}

function graphToken(element, name) {
  if (!element || typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') return ''
  try {
    const computed = window.getComputedStyle(element)
    return computed && typeof computed.getPropertyValue === 'function' ? computed.getPropertyValue(name).trim() : ''
  } catch {
    return ''
  }
}

/** Resolve every token the canvas needs once per draw, from the live theme. */
function readGraphColours(element) {
  const colours = {}
  for (const token of GRAPH_TOKENS) colours[token] = graphToken(element, token)
  return colours
}

/**
 * Force layout in world coordinates around the origin. Degree-weighted springs
 * pull hubs in, sampled repulsion keeps a large slice from collapsing, and the
 * result only depends on the node and edge order, so re-renders do not drift.
 */
function layoutGraph(nodes, edges) {
  const count = nodes.length
  const positions = new Map()
  if (count === 0) return positions
  const radius = 60 + Math.sqrt(count) * 34
  nodes.forEach((node, index) => {
    const angle = (index / count) * Math.PI * 2
    positions.set(node.id, {
      x: Math.cos(angle) * radius,
      y: Math.sin(angle) * radius,
      vx: 0,
      vy: 0,
    })
  })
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
      const pa = positions.get(nodes[i].id)
      for (let j = i + stride; j < count; j += stride) {
        const pb = positions.get(nodes[j].id)
        const dx = pa.x - pb.x
        const dy = pa.y - pb.y
        const distance = Math.sqrt(dx * dx + dy * dy) || 0.01
        if (distance > radius * 1.5) continue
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
  }
  return positions
}

/** Camera that puts every node on screen with a margin. */
function fitCamera(positions, width, height) {
  if (positions.size === 0) return { k: 1, tx: width / 2, ty: height / 2 }
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (const point of positions.values()) {
    minX = Math.min(minX, point.x)
    maxX = Math.max(maxX, point.x)
    minY = Math.min(minY, point.y)
    maxY = Math.max(maxY, point.y)
  }
  const pad = 40
  const spanX = Math.max(1, maxX - minX)
  const spanY = Math.max(1, maxY - minY)
  const zoom = Math.max(
    GRAPH_MIN_ZOOM,
    Math.min((width - pad * 2) / spanX, (height - pad * 2) / spanY, 2.5),
  )
  return {
    k: zoom,
    tx: width / 2 - ((minX + maxX) / 2) * zoom,
    ty: height / 2 - ((minY + maxY) / 2) * zoom,
  }
}

/** Zoom towards a screen point, keeping the world point under it fixed. */
function zoomAt(camera, factor, screenX, screenY) {
  const zoom = Math.max(GRAPH_MIN_ZOOM, Math.min(GRAPH_MAX_ZOOM, camera.k * factor))
  const ratio = zoom / camera.k
  return {
    k: zoom,
    tx: screenX - (screenX - camera.tx) * ratio,
    ty: screenY - (screenY - camera.ty) * ratio,
  }
}

/** Topmost node within a few pixels of a screen point, or undefined. */
function graphNodeAt(nodes, positions, camera, point, width, height) {
  let best
  let bestDistance = Infinity
  for (const node of nodes) {
    const position = positions.get(node.id)
    if (!position) continue
    const x = position.x * camera.k + camera.tx
    const y = position.y * camera.k + camera.ty
    if (x < -40 || y < -40 || x > width + 40 || y > height + 40) continue
    const distance = Math.hypot(point.x - x, point.y - y)
    const reach = Math.max(9, graphRadius(node, camera.k) + 4)
    if (distance <= reach && distance < bestDistance) {
      best = node
      bestDistance = distance
    }
  }
  return best
}

/** Paint one frame. Everything is drawn in CSS pixels after the DPR transform. */
function drawGraph(context, options) {
  const { width, height, dpr, camera, nodes, edges, positions, selected, hovered, neighbours, colours } = options
  context.setTransform(dpr, 0, 0, dpr, 0, 0)
  context.clearRect(0, 0, width, height)
  const screenX = (point) => point.x * camera.k + camera.tx
  const screenY = (point) => point.y * camera.k + camera.ty

  context.lineWidth = 1
  for (const edge of edges) {
    const from = positions.get(edge.from)
    const to = positions.get(edge.to)
    if (!from || !to) continue
    const related = selected !== undefined && (edge.from === selected || edge.to === selected)
    const stroke = related ? colours['--dsw-alias-brand-primary'] : colours['--dsw-alias-border-l2']
    if (!stroke) continue
    context.globalAlpha = selected === undefined ? 0.42 : related ? 0.9 : 0.07
    context.strokeStyle = stroke
    context.beginPath()
    context.moveTo(screenX(from), screenY(from))
    context.lineTo(screenX(to), screenY(to))
    context.stroke()
  }

  for (const node of nodes) {
    const position = positions.get(node.id)
    if (!position) continue
    const x = screenX(position)
    const y = screenY(position)
    if (x < -30 || y < -30 || x > width + 30 || y > height + 30) continue
    const fill = colours[GRAPH_LABEL_TOKENS[node.label] || GRAPH_DEFAULT_TOKEN]
    if (!fill) continue
    const isSelected = node.id === selected
    const isHovered = node.id === hovered
    const dim = neighbours !== undefined && !neighbours.has(node.id)
    context.globalAlpha = dim ? 0.2 : 0.95
    context.beginPath()
    context.arc(x, y, graphRadius(node, camera.k) + (isSelected || isHovered ? 2.4 : 0), 0, Math.PI * 2)
    context.fillStyle = fill
    context.fill()
    if (isSelected || isHovered) {
      const ring = colours['--dsw-alias-label-primary']
      if (ring) {
        context.lineWidth = 1.6
        context.strokeStyle = ring
        context.stroke()
      }
    }
  }

  const showLabels = camera.k >= 1.15
  const labelColour = colours['--dsw-alias-label-secondary']
  if (labelColour) {
    context.font = '11px ui-sans-serif, system-ui, sans-serif'
    context.textBaseline = 'middle'
    context.fillStyle = labelColour
    for (const node of nodes) {
      const position = positions.get(node.id)
      if (!position) continue
      const isSelected = node.id === selected
      const isHovered = node.id === hovered
      if (!showLabels && !isSelected && !isHovered) continue
      const dim = neighbours !== undefined && !neighbours.has(node.id)
      context.globalAlpha = dim ? 0.25 : 0.9
      const name = node.name.length > 28 ? `${node.name.slice(0, 27)}…` : node.name
      context.fillText(name, screenX(position) + graphRadius(node, camera.k) + 5, screenY(position))
    }
  }
  context.globalAlpha = 1
}

function GraphImage({ graph, width, height, selected, onSelect }) {
  const nodes = graph.nodes
  const positions = React.useMemo(() => layoutGraph(nodes, graph.edges), [graph])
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
        x1: a.x + width / 2, y1: a.y + height / 2, x2: b.x + width / 2, y2: b.y + height / 2,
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
      return h('g', { key: node.id, onClick: () => onSelect(isSelected ? undefined : node.id), style: { cursor: 'pointer' } },
        h('circle', {
          cx: point.x + width / 2,
          cy: point.y + height / 2,
          r: isSelected ? 7 : graphRadius(node, 1),
          fill: `var(${GRAPH_LABEL_TOKENS[node.label] || GRAPH_DEFAULT_TOKEN})`,
          stroke: isSelected ? 'var(--dsw-alias-label-primary)' : 'none',
          strokeWidth: isSelected ? 2 : 0,
          opacity: dim ? 0.2 : 0.95,
        }),
        h('title', null, `${node.qname}\n${node.label}${node.file ? ` · ${node.file}:${node.line}` : ''}`),
      )
    })),
  )
}

function GraphCanvas({ graph, selected, onSelect }) {
  const nodes = graph.nodes
  const edges = graph.edges
  const wrapRef = React.useRef(null)
  const canvasRef = React.useRef(null)
  const dragRef = React.useRef(null)
  const [size, setSize] = React.useState({ width: 900, height: 520 })
  const [camera, setCamera] = React.useState(null)
  const [hovered, setHovered] = React.useState(null)
  const [drawable, setDrawable] = React.useState(true)
  const positions = React.useMemo(() => layoutGraph(nodes, edges), [graph])
  const neighbours = React.useMemo(() => {
    if (selected === undefined) return undefined
    const set = new Set([selected])
    for (const edge of edges) {
      if (edge.from === selected) set.add(edge.to)
      if (edge.to === selected) set.add(edge.from)
    }
    return set
  }, [graph, selected])

  // Track the element box so the backing store matches the CSS box.
  React.useEffect(() => {
    const element = wrapRef.current
    if (!element || typeof element.getBoundingClientRect !== 'function') return undefined
    const measure = () => {
      const rect = element.getBoundingClientRect()
      const width = Math.round(rect.width) || 900
      const height = Math.round(rect.height) || 520
      setSize((previous) => (previous.width === width && previous.height === height ? previous : { width, height }))
    }
    measure()
    if (typeof window !== 'undefined' && typeof window.ResizeObserver === 'function') {
      const observer = new window.ResizeObserver(measure)
      observer.observe(element)
      return () => observer.disconnect()
    }
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('resize', measure)
      return () => window.removeEventListener('resize', measure)
    }
    return undefined
  }, [])

  const fit = React.useCallback(() => {
    setCamera(fitCamera(positions, size.width, size.height))
  }, [positions, size.width, size.height])

  React.useEffect(() => { fit() }, [fit])

  // Draw: colours come from the live theme, so light and dark both work.
  React.useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || typeof canvas.getContext !== 'function') return
    let context = null
    try {
      context = canvas.getContext('2d')
    } catch {
      context = null
    }
    if (!context) {
      setDrawable(false)
      return
    }
    const dpr = Math.min(2, Math.max(1, (typeof window !== 'undefined' && window.devicePixelRatio) || 1))
    const pixelWidth = Math.max(1, Math.round(size.width * dpr))
    const pixelHeight = Math.max(1, Math.round(size.height * dpr))
    if (canvas.width !== pixelWidth) canvas.width = pixelWidth
    if (canvas.height !== pixelHeight) canvas.height = pixelHeight
    const active = camera === null ? fitCamera(positions, size.width, size.height) : camera
    drawGraph(context, {
      width: size.width,
      height: size.height,
      dpr,
      camera: active,
      nodes,
      edges,
      positions,
      selected,
      hovered: hovered === null ? undefined : hovered,
      neighbours,
      colours: readGraphColours(canvas),
    })
    canvas.dataset.zoom = active.k.toFixed(3)
    canvas.dataset.offset = `${Math.round(active.tx)},${Math.round(active.ty)}`
  }, [graph, positions, camera, selected, hovered, neighbours, size])

  // Zoom at the cursor. A native listener so preventDefault is allowed.
  React.useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || typeof canvas.addEventListener !== 'function') return undefined
    const onWheel = (event) => {
      if (typeof event.preventDefault === 'function') event.preventDefault()
      const rect = typeof canvas.getBoundingClientRect === 'function' ? canvas.getBoundingClientRect() : { left: 0, top: 0 }
      const screenX = (event.clientX || 0) - (rect.left || 0)
      const screenY = (event.clientY || 0) - (rect.top || 0)
      const factor = Math.exp(-(event.deltaY || 0) * 0.0016)
      setCamera((previous) => (previous === null ? previous : zoomAt(previous, factor, screenX, screenY)))
    }
    canvas.addEventListener('wheel', onWheel, { passive: false })
    return () => canvas.removeEventListener('wheel', onWheel)
  }, [])

  const localPoint = (event) => {
    const canvas = canvasRef.current
    const rect = canvas && typeof canvas.getBoundingClientRect === 'function' ? canvas.getBoundingClientRect() : { left: 0, top: 0 }
    return { x: (event.clientX || 0) - (rect.left || 0), y: (event.clientY || 0) - (rect.top || 0) }
  }

  const hitAt = (point) => (camera === null ? undefined : graphNodeAt(nodes, positions, camera, point, size.width, size.height))

  const onMouseDown = (event) => {
    if (event.button !== undefined && event.button !== 0) return
    const point = localPoint(event)
    dragRef.current = { x: point.x, y: point.y, originX: camera === null ? 0 : camera.tx, originY: camera === null ? 0 : camera.ty, camera, moved: false }
  }

  const onMouseMove = (event) => {
    const point = localPoint(event)
    const drag = dragRef.current
    if (drag && drag.camera !== null) {
      const dx = point.x - drag.x
      const dy = point.y - drag.y
      if (!drag.moved && Math.hypot(dx, dy) > 3) drag.moved = true
      if (drag.moved) {
        setCamera({ k: drag.camera.k, tx: drag.originX + dx, ty: drag.originY + dy })
        return
      }
    }
    const hit = hitAt(point)
    const next = hit ? hit.id : null
    setHovered((previous) => (previous === next ? previous : next))
  }

  const onMouseUp = (event) => {
    const drag = dragRef.current
    dragRef.current = null
    if (!drag || drag.moved) return
    const hit = hitAt(localPoint(event))
    if (hit) onSelect(hit.id === selected ? undefined : hit.id)
  }

  const onMouseLeave = () => {
    dragRef.current = null
    setHovered(null)
  }

  const onKeyDown = (event) => {
    const key = event.key
    const step = 48
    const zoom = (factor) => setCamera((previous) => (previous === null ? previous : zoomAt(previous, factor, size.width / 2, size.height / 2)))
    if (key === 'ArrowLeft') { setCamera((previous) => (previous === null ? previous : { k: previous.k, tx: previous.tx + step, ty: previous.ty })); event.preventDefault() }
    else if (key === 'ArrowRight') { setCamera((previous) => (previous === null ? previous : { k: previous.k, tx: previous.tx - step, ty: previous.ty })); event.preventDefault() }
    else if (key === 'ArrowUp') { setCamera((previous) => (previous === null ? previous : { k: previous.k, tx: previous.tx, ty: previous.ty + step })); event.preventDefault() }
    else if (key === 'ArrowDown') { setCamera((previous) => (previous === null ? previous : { k: previous.k, tx: previous.tx, ty: previous.ty - step })); event.preventDefault() }
    else if (key === '+' || key === '=') { zoom(1.25); event.preventDefault() }
    else if (key === '-' || key === '_') { zoom(0.8); event.preventDefault() }
    else if (key === '0') { fit(); event.preventDefault() }
  }

  if (!drawable) {
    return h('div', { className: 'dsh-loom-graph-wrap', ref: wrapRef },
      h(GraphImage, { graph, width: size.width, height: size.height, selected, onSelect }),
      h('div', { className: 'dsh-loom-graph-note' }, 'Canvas is unavailable here; showing a static layout.'),
    )
  }

  const zoomPercent = camera === null ? 100 : Math.round(camera.k * 100)
  const zoomBy = (factor) => setCamera((previous) => (previous === null ? previous : zoomAt(previous, factor, size.width / 2, size.height / 2)))
  return h('div', { className: 'dsh-loom-graph-wrap', ref: wrapRef },
    h('canvas', {
      ref: canvasRef,
      className: 'dsh-loom-graph-canvas',
      tabIndex: 0,
      role: 'img',
      'aria-label': `Codebase graph: ${nodes.length} nodes, ${edges.length} edges. Drag to pan, scroll to zoom, arrow keys to move.`,
      onMouseDown,
      onMouseMove,
      onMouseUp,
      onMouseLeave,
      onKeyDown,
    }),
    h('div', { className: 'dsh-loom-graph-tools' },
      h('button', { type: 'button', className: 'dsh-loom-graph-tool', title: 'Zoom in', onClick: () => zoomBy(1.25) }, '+'),
      h('button', { type: 'button', className: 'dsh-loom-graph-tool', title: 'Zoom out', onClick: () => zoomBy(0.8) }, '−'),
      h('button', { type: 'button', className: 'dsh-loom-graph-tool is-wide', title: 'Fit the graph', onClick: fit }, 'Fit'),
      h('span', { className: 'dsh-loom-graph-zoom' }, `${zoomPercent}%`),
    ),
    h('div', { className: 'dsh-loom-graph-note' }, 'drag to pan · scroll to zoom · click a node to inspect'),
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
        h(GraphCanvas, { graph, selected, onSelect: setSelected }),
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
