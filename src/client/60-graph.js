// Graph tab: the whole index at a glance.
//
// The layout runs once per slice, deterministic, no animation loop, and a
// canvas camera does the exploring: drag to pan, wheel to zoom at the cursor,
// click to inspect. One canvas keeps a 6,000-node slice cheap where one DOM
// element per node does not. The same layout is also viewable through a 2.5D
// camera (drag to orbit), which costs no dependency and no WebGL: it is the
// same projection with a yaw and a tilt. If a platform has no 2D context the
// view falls back to a static SVG so the tab still shows the shape.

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
  '--dsw-alias-bg-layer-2',
]))
// Text keeps at least 0.62 alpha even for dimmed non-neighbours: on the
// harness tokens that stays above 3:1 in both light and dark themes, while a
// 0.25 label was below 1.6:1 and unreadable.
const GRAPH_LABEL_ALPHA = { normal: 0.9, dim: 0.62 }
const GRAPH_NODE_ALPHA = { normal: 0.95, dim: 0.45 }
const GRAPH_OBLIQUE = { yaw: -0.52, pitch: 1.02 }
const GRAPH_PITCH_LIMIT = Math.PI / 2 - 0.08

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
 * One-shot WebGL2 capability probe.
 *
 * The graph never requires WebGL2: the Canvas2D renderer is the guaranteed
 * path. Chromium deprecated the automatic SwiftShader fallback, so a GPU-less
 * host must not be able to blank the tab, this only records whether WebGL2 is
 * actually usable, for diagnostics and for a future renderer. A context is
 * "usable" only if it exposes real shader entry points, which is also what
 * keeps the jsdom test doubles from being mistaken for a GPU.
 */
function probeWebgl2(canvas) {
  if (canvas && canvas.dataset && canvas.dataset.webgl2 !== undefined) return canvas.dataset.webgl2 === 'yes'
  let available = false
  try {
    if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
      const probe = document.createElement('canvas')
      const context = typeof probe.getContext === 'function' ? probe.getContext('webgl2') : null
      available = context !== null && context !== undefined && typeof context.createShader === 'function' && typeof context.getParameter === 'function'
      if (available && typeof context.getExtension === 'function') {
        const lose = context.getExtension('WEBGL_lose_context')
        if (lose && typeof lose.loseContext === 'function') lose.loseContext()
      }
    }
  } catch {
    available = false
  }
  if (canvas && canvas.dataset) canvas.dataset.webgl2 = available ? 'yes' : 'no'
  return available
}

function graphLabelText(node) {
  return node.name.length > 28 ? `${node.name.slice(0, 27)}…` : node.name
}

/** Paint one flat frame. Everything is drawn in CSS pixels after the DPR transform. */
function drawGraph(context, options) {
  const { width, height, dpr, camera, nodes, edges, positions, selected, hovered, neighbours, colours, hubs } = options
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
    context.globalAlpha = selected === undefined ? 0.5 : related ? 0.9 : 0.12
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
    context.globalAlpha = dim ? GRAPH_NODE_ALPHA.dim : GRAPH_NODE_ALPHA.normal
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
  const labelColour = colours['--dsw-alias-label-primary'] || colours['--dsw-alias-label-secondary']
  if (labelColour) {
    context.font = '11px ui-sans-serif, system-ui, sans-serif'
    context.textBaseline = 'middle'
    context.fillStyle = labelColour
    const labels = visibleLabels(nodes, positions, camera, width, height, showLabels ? { selected, hovered, priority: hubs } : { selected, hovered, priority: hubs, only: hubs })
    for (const label of labels) {
      const dim = neighbours !== undefined && !neighbours.has(label.node.id)
      context.globalAlpha = dim ? GRAPH_LABEL_ALPHA.dim : GRAPH_LABEL_ALPHA.normal
      context.fillText(graphLabelText(label.node), label.x + graphRadius(label.node, camera.k) + 5, label.y)
    }
  }
  context.globalAlpha = 1
}

/**
 * Paint one oblique frame. Nodes are sorted far-to-near so a near node covers
 * the edges behind it, the occlusion cue that makes depth legible without
 * stereo. Glyphs stay screen-aligned, so labels are as readable at a tilt as
 * they are from the top.
 */
function drawGraph3D(context, options) {
  const { width, height, dpr, view, nodes, edges, positions, projected, selected, hovered, neighbours, colours, hubs } = options
  context.setTransform(dpr, 0, 0, dpr, 0, 0)
  context.clearRect(0, 0, width, height)
  const depthOf = (id) => {
    const point = projected.get(id)
    return point === undefined ? 0 : point.z
  }
  const drawEdges = edges.map((edge, index) => ({ edge, index, depth: (depthOf(edge.from) + depthOf(edge.to)) / 2 }))
  drawEdges.sort((left, right) => right.depth - left.depth)
  context.lineWidth = 1
  for (const entry of drawEdges) {
    const edge = entry.edge
    const from = projected.get(edge.from)
    const to = projected.get(edge.to)
    if (!from || !to) continue
    const related = selected !== undefined && (edge.from === selected || edge.to === selected)
    const stroke = related ? colours['--dsw-alias-brand-primary'] : colours['--dsw-alias-border-l2']
    if (!stroke) continue
    context.globalAlpha = selected === undefined ? 0.34 : related ? 0.85 : 0.09
    context.strokeStyle = stroke
    context.beginPath()
    context.moveTo(from.x, from.y)
    context.lineTo(to.x, to.y)
    context.stroke()
  }

  const order = nodes.map((node, index) => ({ node, index }))
  order.sort((left, right) => depthOf(right.node.id) - depthOf(left.node.id) || left.index - right.index)
  // Far marks fade toward the background; near ones stay at full weight. Text
  // keeps its fixed alpha (see GRAPH_LABEL_ALPHA) so labels stay above 3:1.
  let zNear = Infinity
  let zFar = -Infinity
  for (const point of projected.values()) {
    zNear = Math.min(zNear, point.z)
    zFar = Math.max(zFar, point.z)
  }
  const span = zFar - zNear
  const depthFade = (z) => (span > 0 ? 1 - 0.45 * ((z - zNear) / span) : 1)
  for (const entry of order) {
    const node = entry.node
    const position = projected.get(node.id)
    if (!position) continue
    if (position.x < -40 || position.y < -40 || position.x > width + 40 || position.y > height + 40) continue
    const fill = colours[GRAPH_LABEL_TOKENS[node.label] || GRAPH_DEFAULT_TOKEN]
    if (!fill) continue
    const isSelected = node.id === selected
    const isHovered = node.id === hovered
    const dim = neighbours !== undefined && !neighbours.has(node.id)
    const radius = Math.max(1.6, graphRadius(node, view.k) * position.scale)
    context.globalAlpha = (dim ? GRAPH_NODE_ALPHA.dim * 0.9 : GRAPH_NODE_ALPHA.normal) * depthFade(position.z)
    context.beginPath()
    context.arc(position.x, position.y, radius + (isSelected || isHovered ? 2.4 : 0), 0, Math.PI * 2)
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
    position.radius = radius
  }

  const labelColour = colours['--dsw-alias-label-primary'] || colours['--dsw-alias-label-secondary']
  if (labelColour) {
    context.font = '11px ui-sans-serif, system-ui, sans-serif'
    context.textBaseline = 'middle'
    context.fillStyle = labelColour
    const flat = { k: 1, tx: 0, ty: 0 }
    const labels = visibleLabels(nodes, projected, flat, width, height, view.k >= 1.05 ? { selected, hovered, cell: 84, priority: hubs } : { selected, hovered, cell: 84, priority: hubs, only: hubs })
    for (const label of labels) {
      const point = projected.get(label.node.id)
      const dim = neighbours !== undefined && !neighbours.has(label.node.id)
      context.globalAlpha = dim ? GRAPH_LABEL_ALPHA.dim : GRAPH_LABEL_ALPHA.normal
      context.fillText(graphLabelText(label.node), label.x + (point.radius || 3) + 5, label.y)
    }
  }
  context.globalAlpha = 1
}

/** Static fallback when the platform has no 2D context. */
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
        opacity: dim ? 0.2 : 0.5,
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
          opacity: dim ? 0.45 : 0.95,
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
  const [orbit, setOrbit] = React.useState({ yaw: 0, pitch: 0 })
  const [mode, setMode] = React.useState('flat')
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
  // The ten busiest nodes keep their names when the zoom is too far out for
  // every label: an unlabelled dot cloud says "graph" but not "whose graph".
  const hubs = React.useMemo(() => {
    const degree = new Map()
    for (const edge of edges) {
      degree.set(edge.from, (degree.get(edge.from) || 0) + 1)
      degree.set(edge.to, (degree.get(edge.to) || 0) + 1)
    }
    for (const node of nodes) if (!degree.has(node.id)) degree.set(node.id, 0)
    const ranked = Array.from(degree.entries())
      .sort((left, right) => right[1] - left[1] || String(left[0]).localeCompare(String(right[0])))
      .slice(0, 10)
    // A Map keeps the degree order: the busiest name gets its box placed first.
    const rankedHubs = new Map()
    for (const [index, entry] of ranked.entries()) rankedHubs.set(entry[0], ranked.length - index)
    return rankedHubs
  }, [graph])
  const active = camera === null ? fitCamera(positions, size.width, size.height) : camera
  const projected = React.useMemo(
    () => projectGraph(positions, graphView(active, orbit.yaw, orbit.pitch), size.width, size.height),
    [positions, active.k, active.tx, active.ty, orbit.yaw, orbit.pitch, size.width, size.height],
  )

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
    if (mode === 'flat') {
      setCamera(fitCamera(positions, size.width, size.height))
      return
    }
    const fitted = fitView(positions, graphView(camera === null ? fitCamera(positions, size.width, size.height) : camera, orbit.yaw, orbit.pitch), size.width, size.height)
    setCamera({ k: fitted.k, tx: fitted.tx, ty: fitted.ty })
  }, [mode, positions, size.width, size.height, orbit.yaw, orbit.pitch, camera])

  React.useEffect(() => { setCamera(fitCamera(positions, size.width, size.height)) }, [positions, size.width, size.height])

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
    const colours = readGraphColours(canvas)
    probeWebgl2(canvas)
    canvas.dataset.renderer = 'canvas2d'
    if (mode === 'flat') {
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
        hubs,
        colours,
      })
    } else {
      drawGraph3D(context, {
        width: size.width,
        height: size.height,
        dpr,
        view: graphView(active, orbit.yaw, orbit.pitch),
        nodes,
        edges,
        positions,
        projected,
        selected,
        hovered: hovered === null ? undefined : hovered,
        neighbours,
        hubs,
        colours,
      })
    }
    canvas.dataset.zoom = active.k.toFixed(3)
    canvas.dataset.offset = `${Math.round(active.tx)},${Math.round(active.ty)}`
    canvas.dataset.view = mode
    canvas.dataset.orbit = `${orbit.yaw.toFixed(2)},${orbit.pitch.toFixed(2)}`
  }, [graph, mode, positions, projected, active, orbit.yaw, orbit.pitch, selected, hovered, neighbours, hubs, size])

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

  const hitAt = (point) => (mode === 'flat'
    ? graphNodeAt(nodes, positions, active, point, size.width, size.height)
    : graphNodeAtProjected(nodes, projected, point, size.width, size.height))

  const onMouseDown = (event) => {
    if (event.button !== undefined && event.button !== 0) return
    const point = localPoint(event)
    dragRef.current = {
      x: point.x, y: point.y, moved: false,
      camera: active,
      orbit,
      orbiting: mode === 'orbit' && event.shiftKey !== true,
    }
  }

  const onMouseMove = (event) => {
    const point = localPoint(event)
    const drag = dragRef.current
    if (drag && drag.camera !== null) {
      const dx = point.x - drag.x
      const dy = point.y - drag.y
      if (!drag.moved && Math.hypot(dx, dy) > 3) drag.moved = true
      if (drag.moved) {
        if (drag.orbiting) {
          const yaw = drag.orbit.yaw - dx * 0.006
          const pitch = Math.max(0, Math.min(GRAPH_PITCH_LIMIT, drag.orbit.pitch + dy * 0.005))
          setOrbit({ yaw, pitch })
        } else {
          setCamera({ k: drag.camera.k, tx: drag.camera.tx + dx, ty: drag.camera.ty + dy })
        }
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
    if (key === 'ArrowLeft') {
      if (mode === 'orbit') setOrbit((view) => ({ ...view, yaw: view.yaw + 0.08 }))
      else setCamera((previous) => (previous === null ? previous : { k: previous.k, tx: previous.tx + step, ty: previous.ty }))
      event.preventDefault()
    } else if (key === 'ArrowRight') {
      if (mode === 'orbit') setOrbit((view) => ({ ...view, yaw: view.yaw - 0.08 }))
      else setCamera((previous) => (previous === null ? previous : { k: previous.k, tx: previous.tx - step, ty: previous.ty }))
      event.preventDefault()
    } else if (key === 'ArrowUp') {
      if (mode === 'orbit') setOrbit((view) => ({ ...view, pitch: Math.max(0, view.pitch - 0.06) }))
      else setCamera((previous) => (previous === null ? previous : { k: previous.k, tx: previous.tx, ty: previous.ty + step }))
      event.preventDefault()
    } else if (key === 'ArrowDown') {
      if (mode === 'orbit') setOrbit((view) => ({ ...view, pitch: Math.min(GRAPH_PITCH_LIMIT, view.pitch + 0.06) }))
      else setCamera((previous) => (previous === null ? previous : { k: previous.k, tx: previous.tx, ty: previous.ty - step }))
      event.preventDefault()
    } else if (key === '+' || key === '=') { zoom(1.25); event.preventDefault() }
    else if (key === '-' || key === '_') { zoom(0.8); event.preventDefault() }
    else if (key === '0') { fit(); event.preventDefault() }
    else if (key === 't' || key === 'T') { topView(); event.preventDefault() }
  }

  const topView = () => {
    setOrbit({ yaw: 0, pitch: 0 })
    setMode('flat')
    setCamera(fitCamera(positions, size.width, size.height))
  }

  const toggleMode = () => {
    if (mode === 'flat') {
      setOrbit(GRAPH_OBLIQUE)
      const fitted = fitView(positions, graphView({ k: 1, tx: 0, ty: 0 }, GRAPH_OBLIQUE.yaw, GRAPH_OBLIQUE.pitch), size.width, size.height)
      setCamera({ k: fitted.k, tx: fitted.tx, ty: fitted.ty })
      setMode('orbit')
      return
    }
    topView()
    setMode('flat')
  }

  if (!drawable) {
    return h('div', { className: 'dsh-loom-graph-wrap', ref: wrapRef },
      h(GraphImage, { graph, width: size.width, height: size.height, selected, onSelect }),
      h('div', { className: 'dsh-loom-graph-note' }, 'Canvas is unavailable here; showing a static layout.'),
    )
  }

  const zoomPercent = Math.round(active.k * 100)
  const zoomBy = (factor) => setCamera((previous) => (previous === null ? previous : zoomAt(previous, factor, size.width / 2, size.height / 2)))
  return h('div', { className: 'dsh-loom-graph-wrap', ref: wrapRef },
    h('canvas', {
      ref: canvasRef,
      className: 'dsh-loom-graph-canvas',
      tabIndex: 0,
      role: 'img',
      'aria-label': `Codebase graph: ${nodes.length} nodes, ${edges.length} edges. Drag to ${mode === 'orbit' ? 'orbit' : 'pan'}, scroll to zoom, arrow keys to move.`,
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
      h('button', { type: 'button', className: 'dsh-loom-graph-tool is-wide', title: mode === 'flat' ? 'Orbit the graph in 2.5D' : 'Return to the flat view', onClick: toggleMode }, mode === 'flat' ? '3D' : '2D'),
      mode === 'orbit' ? h('button', { type: 'button', className: 'dsh-loom-graph-tool is-wide', title: 'Back to the top view', onClick: topView }, 'Top') : null,
      h('span', { className: 'dsh-loom-graph-zoom' }, `${zoomPercent}%`),
    ),
    h('div', { className: 'dsh-loom-graph-note' }, mode === 'flat'
      ? 'drag to pan · scroll to zoom · click a node to inspect · 3D orbits the same layout'
      : 'drag to orbit · shift-drag to pan · scroll to zoom · arrows tilt · Top returns to the flat view'),
  )
}

/** Legend for the labels actually present in this slice. */
function GraphLegend({ graph }) {
  const seen = []
  const kinds = new Set()
  for (const node of graph.nodes) {
    if (kinds.has(node.label)) continue
    kinds.add(node.label)
    seen.push({ label: node.label, colour: `var(${GRAPH_LABEL_TOKENS[node.label] || GRAPH_DEFAULT_TOKEN})` })
  }
  seen.sort((left, right) => left.label.localeCompare(right.label))
  return h(Legend, { items: seen.slice(0, 10) })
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
  const nodes = graph && Array.isArray(graph.nodes) ? graph.nodes : []
  const edges = graph && Array.isArray(graph.edges) ? graph.edges : []
  const node = selected !== undefined ? nodes.find((entry) => entry.id === selected) : undefined
  // The slice the canvas is showing is the truth: keep the box in step with it
  // instead of leaving a stale default next to a 700-node drawing.
  React.useEffect(() => {
    if (nodes.length > 0) setLimit(String(nodes.length))
  }, [nodes.length])
  return h('div', { className: 'dsh-loom-body' },
    h(PageHead, {
      eyebrow: 'Every edge at once',
      title: 'Graph',
      meta: nodes.length === 0 ? 'load a slice of the index to draw it' : `${count(nodes.length)} nodes · ${count(edges.length)} edges${graph.truncated ? ' · truncated slice' : ''}`,
    }),
    h('form', { className: 'dsh-loom-form', onSubmit: (event) => { event.preventDefault(); reload() } },
      h('input', { className: 'dsh-loom-input', value: limit, placeholder: 'max nodes', onChange: (event) => setLimit(event.target.value) }),
      h('input', { className: 'dsh-loom-input', value: label, placeholder: 'label (Function, Class, …)', onChange: (event) => setLabel(event.target.value) }),
      h(Button, { onClick: reload }, 'Load slice'),
    ),
    nodes.length === 0
      ? h(StateBlock, {
        icon: 'graph',
        title: 'Nothing to draw',
        hint: 'Index a project, then load a slice. 400 nodes is a good first look; 6,000 still moves smoothly.',
      })
      : h(Split, {
        resizable: true,
        storageKey: 'loom.rail.graph',
        children: [
          h(Section, { title: 'Canvas', meta: `${count(nodes.length)} nodes · layout runs once per slice` },
            h(GraphCanvas, { graph, selected, onSelect: setSelected }),
          ),
        ],
        aside: [
          h(Section, { title: 'Inspector', meta: node === undefined ? 'no node selected' : 'selected' },
            node === undefined
              ? h('div', { className: 'dsh-loom-muted' }, 'Click a node to read its qualified name, file and properties. Hovering names it without a click.')
              : h('div', { className: 'dsh-loom-panel-card dsh-loom-stack' },
                h('div', { className: 'dsh-loom-card-name' }, node.name),
                h('div', { className: 'dsh-loom-muted' }, `${node.label} · ${node.qname}`),
                h('div', { className: 'dsh-loom-mono' }, `${node.file || '(no file)'}:${node.line || 0}`),
                node.props && Object.keys(node.props).length > 0
                  ? h('div', { className: 'dsh-loom-muted' }, Object.entries(node.props).map(([key, value]) => `${key}=${String(value)}`).join(' · '))
                  : null,
              ),
          ),
          h(Section, { title: 'Labels', meta: 'colour by node kind' }, h(GraphLegend, { graph: { nodes } })),
        ],
      }),
  )
}
