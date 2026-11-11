// Loom client half, Overview hero: the whole graph as a depth-graded sphere.
//
// The sphere is a projection, not a layout: every node keeps its payload order
// and its kind colour, so the hero and the Graph tab describe the same graph.
// Points sit on a Fibonacci sphere (even coverage, no clumping at the poles),
// the camera spins slowly unless the user asked for reduced motion, and the
// satellites are the project's real heaviest files with connector lines that
// land on the node they name.

const HERO_GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5))
const HERO_DISTANCE = 3.6
const HERO_SATELLITES = 5
const HERO_HOTSPOT_NODES = 20
const HERO_DRIFT = 0.00004
const HERO_RING_STEPS = 72

/** Even points on the unit sphere, in payload order. */
function heroSpherePoints(nodes) {
  const points = new Map()
  const total = nodes.length
  if (total === 0) return points
  for (let index = 0; index < total; index += 1) {
    const y = total === 1 ? 0 : 1 - (index / (total - 1)) * 2
    const ring = Math.sqrt(Math.max(0, 1 - y * y))
    const theta = index * HERO_GOLDEN_ANGLE
    points.set(nodes[index].id, { x: Math.cos(theta) * ring, y, z: Math.sin(theta) * ring })
  }
  return points
}

/**
 * Rotate the sphere and project it with a perspective divide.
 *
 * `view` carries yaw, pitch, radius, cx, cy and an optional distance. Depth is
 * returned as z (positive toward the viewer) so the caller can sort far to near
 * and fade the back of the sphere instead of drawing it flat.
 */
function heroProject(points, view) {
  const projected = new Map()
  const cosYaw = Math.cos(view.yaw)
  const sinYaw = Math.sin(view.yaw)
  const cosPitch = Math.cos(view.pitch)
  const sinPitch = Math.sin(view.pitch)
  const distance = view.distance || HERO_DISTANCE
  const radius = view.radius
  for (const [id, point] of points) {
    const x = point.x * cosYaw + point.z * sinYaw
    const z = -point.x * sinYaw + point.z * cosYaw
    const y = point.y * cosPitch - z * sinPitch
    const depth = point.y * sinPitch + z * cosPitch
    const scale = distance / Math.max(0.2, distance - depth)
    projected.set(id, {
      x: view.cx + x * scale * radius,
      y: view.cy + y * scale * radius,
      z: depth,
      scale,
    })
  }
  return projected
}

/** One orbital ring, tilted around the x axis, as projectable points. */
function heroRingPoints(factor, tilt) {
  const points = new Map()
  for (let step = 0; step < HERO_RING_STEPS; step += 1) {
    const angle = (step / HERO_RING_STEPS) * Math.PI * 2
    const x = Math.cos(angle) * factor
    const z = Math.sin(angle) * factor
    points.set(`ring-${step}`, { x, y: -z * Math.sin(tilt), z: z * Math.cos(tilt) })
  }
  return points
}

/**
 * Satellites: the heaviest files in the stats payload, each with a direction
 * and, when the graph slice contains that file, the node the line lands on.
 */
function heroSatellites(input) {
  const stats = input.stats || {}
  const graph = input.graph || {}
  const topFiles = Array.isArray(stats.topFiles) ? stats.topFiles : []
  const nodes = Array.isArray(graph.nodes) ? graph.nodes : []
  const byFile = new Map()
  for (const node of nodes) {
    if (typeof node.file !== 'string' || node.file === '') continue
    if (!byFile.has(node.file)) byFile.set(node.file, node.id)
  }
  const picked = topFiles.slice(0, HERO_SATELLITES)
  const basename = (file) => file.split(/[\\/]/).filter((part) => part !== '').pop() || file
  const seen = new Map()
  for (const entry of picked) {
    const name = basename(typeof entry.file === 'string' ? entry.file : '')
    seen.set(name, (seen.get(name) || 0) + 1)
  }
  return picked.map((entry, index) => {
    const file = typeof entry.file === 'string' ? entry.file : ''
    const count = entry.count ?? entry.nodes ?? 0
    const spread = picked.length === 1 ? 0.5 : index / (picked.length - 1)
    const parts = file.split(/[\\/]/).filter((part) => part !== '')
    const name = basename(file)
    // Two files called client.js are indistinguishable as labels, so a
    // duplicated basename keeps one folder of context.
    const label = (seen.get(name) || 0) > 1 && parts.length > 1 ? `${parts[parts.length - 2]}/${name}` : name
    return {
      key: file,
      file,
      label,
      detail: `${count} node${count === 1 ? '' : 's'}`,
      count,
      angle: -1.25 + spread * 2.5,
      side: index % 2 === 0 ? 1 : -1,
      targetId: byFile.get(file),
    }
  })
}

/** The stat rail: every value derived from the graph or the stats payload. */
function heroMetrics(input, options = {}) {
  const stats = input.stats || {}
  const project = input.project || {}
  const graph = input.graph || {}
  const formatAgo = typeof options.formatAgo === 'function' ? options.formatAgo : (value) => String(value ?? '')
  const nodes = Array.isArray(graph.nodes) ? graph.nodes.length : 0
  const edges = Array.isArray(graph.edges) ? graph.edges.length : 0
  const languages = project.languages !== null && typeof project.languages === 'object' ? project.languages : {}
  const languageNames = Object.keys(languages).sort((left, right) => (languages[right] || 0) - (languages[left] || 0))
  const topFiles = Array.isArray(stats.topFiles) ? stats.topFiles : []
  const hotspots = topFiles.filter((entry) => (entry.count ?? entry.nodes ?? 0) >= HERO_HOTSPOT_NODES).length
  const largest = topFiles.length > 0 ? topFiles[0] : null
  const largestName = largest === null ? 'none' : String(largest.file || '').split(/[\\/]/).filter((part) => part !== '').pop() || 'none'
  const density = nodes === 0 ? 0 : edges / nodes
  return [
    { label: 'Density', value: density.toFixed(2), hint: 'edges per node' },
    {
      label: 'Languages',
      value: String(languageNames.length),
      hint: languageNames.length > 0 ? `mostly ${languageNames[0]}` : 'none recorded',
    },
    { label: 'Hotspots', value: String(hotspots), hint: `files with ${HERO_HOTSPOT_NODES}+ nodes` },
    {
      label: 'Largest file',
      value: largestName,
      hint: largest === null ? 'no file sizes recorded' : `${largest.count ?? largest.nodes ?? 0} nodes`,
    },
    {
      label: 'Freshness',
      value: stats.updatedAt ? formatAgo(stats.updatedAt) : 'none',
      hint: 'last index',
    },
  ]
}

/** Node kinds present in the slice, heaviest first. */
function heroKinds(nodes) {
  const counts = new Map()
  for (const node of nodes) {
    const label = typeof node.label === 'string' && node.label !== '' ? node.label : 'Unknown'
    counts.set(label, (counts.get(label) || 0) + 1)
  }
  return [...counts.entries()]
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .map(([label, count]) => ({ label, count }))
}

/** Static SVG composition: the fallback when a 2D context is unavailable. */
function HeroSvg({ nodes, satellites }) {
  const width = 420
  const height = 320
  const view = { yaw: 0.6, pitch: 0.42, radius: 118, cx: width / 2, cy: height / 2 }
  const points = heroSpherePoints(nodes)
  const projected = heroProject(points, view)
  const order = nodes.map((node) => node.id).filter((id) => projected.has(id))
  order.sort((left, right) => projected.get(left).z - projected.get(right).z)
  return h(
    'svg',
    {
      className: 'dsh-loom-hero-svg',
      viewBox: `0 0 ${width} ${height}`,
      role: 'img',
      'aria-label': `Graph sphere: ${nodes.length} nodes`,
    },
    h(
      'g',
      null,
      order.slice(0, 600).map((id) => {
        const point = projected.get(id)
        const node = nodes.find((entry) => entry.id === id) || {}
        const token = GRAPH_LABEL_TOKENS[node.label] || GRAPH_DEFAULT_TOKEN
        return h('circle', {
          key: id,
          cx: point.x.toFixed(1),
          cy: point.y.toFixed(1),
          r: Math.max(1.2, 2.4 * point.scale).toFixed(1),
          fill: `var(${token})`,
          opacity: (0.3 + 0.6 * ((point.z + 1) / 2)).toFixed(2),
        })
      }),
    ),
    h(
      'g',
      null,
      satellites.map((satellite) => {
        const direction = satellite.side === 1 ? satellite.angle : Math.PI - satellite.angle
        const anchorX = Math.min(width - 8, Math.max(8, view.cx + Math.cos(direction) * view.radius * 1.62))
        const anchorY = Math.min(height - 10, Math.max(10, view.cy + Math.sin(direction) * view.radius * 1.62))
        const target = satellite.targetId !== undefined ? projected.get(satellite.targetId) : undefined
        const targetX = target === undefined ? view.cx + Math.cos(direction) * view.radius * 0.94 : target.x
        const targetY = target === undefined ? view.cy + Math.sin(direction) * view.radius * 0.94 : target.y
        return h(
          'g',
          { key: satellite.key },
          h('line', {
            x1: targetX.toFixed(1),
            y1: targetY.toFixed(1),
            x2: anchorX.toFixed(1),
            y2: anchorY.toFixed(1),
            stroke: 'var(--dsw-alias-border-l2)',
            strokeWidth: 1,
          }),
          h('circle', { cx: targetX.toFixed(1), cy: targetY.toFixed(1), r: 2, fill: 'var(--dsw-alias-brand-primary)' }),
          h(
            'text',
            {
              x: anchorX.toFixed(1),
              y: anchorY.toFixed(1),
              fill: 'var(--dsw-alias-label-primary)',
              fontSize: 10,
              textAnchor: satellite.side === 1 ? 'start' : 'end',
            },
            satellite.label,
          ),
        )
      }),
    ),
  )
}

/** The hero: sphere on the left, derived metrics on the right. */
function HeroSphere({ state, store }) {
  const graph = state.graph && state.graph.graph ? state.graph.graph : state.graph
  const nodes = graph !== null && graph !== undefined && Array.isArray(graph.nodes) ? graph.nodes : []
  const edges = graph !== null && graph !== undefined && Array.isArray(graph.edges) ? graph.edges : []
  const detail = state.detail || {}
  const stats = detail.stats || {}
  const project = detail.project || {}
  const wrapRef = React.useRef(null)
  const canvasRef = React.useRef(null)
  const labelRefs = React.useRef([])
  const [failed, setFailed] = React.useState(false)
  const [size, setSize] = React.useState({ width: 0, height: 0 })
  const satellites = React.useMemo(() => heroSatellites({ graph, stats }), [graph, stats])
  const metrics = React.useMemo(() => heroMetrics({ graph, stats, project }, { formatAgo: ago }), [graph, stats, project])
  const kinds = React.useMemo(() => heroKinds(nodes), [nodes])

  React.useEffect(() => {
    const element = wrapRef.current
    if (element === null || typeof ResizeObserver !== 'function') return undefined
    const observer = new ResizeObserver((entries) => {
      const box = entries[0] !== undefined ? entries[0].contentRect : null
      if (box === null) return
      setSize({ width: Math.round(box.width), height: Math.round(box.height) })
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  React.useEffect(() => {
    if (failed) return undefined
    const canvas = canvasRef.current
    const wrap = wrapRef.current
    if (canvas === null || wrap === null) return undefined
    const width = size.width
    const height = size.height
    if (width < 40 || height < 40) return undefined
    const context = canvas.getContext('2d')
    if (context === null || context === undefined) {
      setFailed(true)
      return undefined
    }
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    canvas.width = Math.round(width * dpr)
    canvas.height = Math.round(height * dpr)
    const colours = readGraphColours(wrap)
    const points = heroSpherePoints(nodes)
    const radius = Math.min(width * 0.24, height * 0.42)
    const view = { yaw: 0.6, pitch: 0.42, radius, cx: width / 2, cy: height / 2, distance: HERO_DISTANCE }
    const rings = [
      { factor: 0.74, tilt: 0.32 },
      { factor: 0.9, tilt: -0.22 },
      { factor: 1.06, tilt: 0.08 },
    ].map((ring) => ({ ...ring, points: heroRingPoints(ring.factor, ring.tilt) }))
    const order = nodes.map((node) => node.id)
    let disposed = false
    let frame = null

    const draw = (yaw) => {
      if (disposed) return
      const current = { ...view, yaw }
      const projected = heroProject(points, current)
      context.setTransform(dpr, 0, 0, dpr, 0, 0)
      context.clearRect(0, 0, width, height)

      // Orbital rings, behind the points.
      context.lineWidth = 1
      context.strokeStyle = colours['--dsw-alias-border-l2'] || colours['--dsw-alias-border-l1']
      for (const ring of rings) {
        const ringProjected = heroProject(ring.points, current)
        context.globalAlpha = 0.5
        context.beginPath()
        let started = false
        for (const point of ringProjected.values()) {
          if (!started) {
            context.moveTo(point.x, point.y)
            started = true
          } else {
            context.lineTo(point.x, point.y)
          }
        }
        context.stroke()
      }

      // Points, far to near, so the front of the sphere reads as the front.
      const sorted = order.filter((id) => projected.has(id))
      sorted.sort((left, right) => projected.get(left).z - projected.get(right).z)
      for (const id of sorted) {
        const point = projected.get(id)
        const node = nodes.find((entry) => entry.id === id) || {}
        const fill = colours[GRAPH_LABEL_TOKENS[node.label] || GRAPH_DEFAULT_TOKEN]
        if (fill === undefined) continue
        const depth = (point.z + 1) / 2
        context.globalAlpha = 0.28 + 0.62 * depth
        context.fillStyle = fill
        context.beginPath()
        context.arc(point.x, point.y, Math.max(1.1, 2.5 * point.scale), 0, Math.PI * 2)
        context.fill()
      }

      // Satellites: a line from the node (or the sphere surface) to the label.
      context.lineWidth = 1
      context.strokeStyle = colours['--dsw-alias-border-l2'] || colours['--dsw-alias-border-l1']
      satellites.forEach((satellite, index) => {
        const direction = satellite.side === 1 ? satellite.angle : Math.PI - satellite.angle
        // A label that leaves the card reads as a bug, so the anchor is clamped
        // to the stage and the connector ends where the label actually sits.
        const anchorX = Math.min(width - 12, Math.max(12, current.cx + Math.cos(direction) * radius * 1.62))
        const anchorY = Math.min(height - 14, Math.max(14, current.cy + Math.sin(direction) * radius * 1.62))
        const target = satellite.targetId !== undefined ? projected.get(satellite.targetId) : undefined
        const targetX = target === undefined ? current.cx + Math.cos(direction) * radius * 0.94 : target.x
        const targetY = target === undefined ? current.cy + Math.sin(direction) * radius * 0.94 : target.y
        context.globalAlpha = 0.55
        context.beginPath()
        context.moveTo(targetX, targetY)
        context.lineTo(anchorX, anchorY)
        context.stroke()
        context.globalAlpha = 0.9
        context.fillStyle = colours['--dsw-alias-brand-primary']
        context.beginPath()
        context.arc(targetX, targetY, 2, 0, Math.PI * 2)
        context.fill()
        const label = labelRefs.current[index]
        if (label !== null && label !== undefined) {
          label.style.transform =
            satellite.side === 1
              ? `translate3d(${Math.round(anchorX)}px, ${Math.round(anchorY)}px, 0) translate(0, -50%)`
              : `translate3d(${Math.round(anchorX)}px, ${Math.round(anchorY)}px, 0) translate(-100%, -50%)`
        }
      })
      context.globalAlpha = 1
    }

    const reduced = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduced) {
      draw(view.yaw)
      return () => {
        disposed = true
      }
    }
    let last = null
    let yaw = view.yaw
    const tick = (time) => {
      if (disposed) return
      if (last !== null) yaw += Math.min(64, time - last) * HERO_DRIFT
      last = time
      try {
        draw(yaw)
      } catch (error) {
        disposed = true
        setFailed(true)
        return
      }
      frame = window.requestAnimationFrame(tick)
    }
    frame = window.requestAnimationFrame(tick)
    return () => {
      disposed = true
      if (frame !== null) window.cancelAnimationFrame(frame)
    }
  }, [nodes, edges, size, satellites, failed])

  if (nodes.length === 0) return null

  return h(
    'section',
    { className: 'dsh-loom-hero', 'aria-label': 'Graph sphere' },
    h(
      'div',
      { className: 'dsh-loom-hero-stage', ref: wrapRef },
      failed
        ? h(HeroSvg, { nodes, satellites })
        : h('canvas', { className: 'dsh-loom-hero-canvas', ref: canvasRef, role: 'img', 'aria-label': `Graph sphere: ${nodes.length} nodes, ${edges.length} edges` }),
      failed
        ? null
        : satellites.map((satellite, index) =>
            h(
              'div',
              {
                key: satellite.key,
                className: 'dsh-loom-hero-label',
                'data-side': satellite.side === 1 ? 'right' : 'left',
                ref: (element) => {
                  labelRefs.current[index] = element
                },
              },
              h('span', { className: 'dsh-loom-hero-label-name' }, satellite.label),
              h('span', { className: 'dsh-loom-hero-label-meta' }, satellite.detail),
            ),
          ),
      h(
        'div',
        { className: 'dsh-loom-hero-caption' },
        h('span', { className: 'dsh-loom-hero-caption-title' }, 'Graph sphere'),
        h('span', { className: 'dsh-loom-hero-caption-meta' }, `${count(nodes.length)} nodes · ${count(edges.length)} edges in view`),
      ),
    ),
    h(
      'div',
      { className: 'dsh-loom-hero-rail' },
      metrics.map((metric) =>
        h(
          'div',
          { key: metric.label, className: 'dsh-loom-hero-metric' },
          h('span', { className: 'dsh-loom-hero-metric-label' }, metric.label),
          h('span', { className: 'dsh-loom-hero-metric-value', title: metric.hint }, metric.value),
          h('span', { className: 'dsh-loom-hero-metric-hint' }, metric.hint),
        ),
      ),
      kinds.length > 0
        ? h(
            'div',
            { className: 'dsh-loom-hero-kinds' },
            kinds.slice(0, 5).map((kind) =>
              h(
                'span',
                { key: kind.label, className: 'dsh-loom-hero-kind' },
                h('span', { className: 'dsh-loom-dot', style: { background: `var(${GRAPH_LABEL_TOKENS[kind.label] || GRAPH_DEFAULT_TOKEN})` } }),
                `${kind.label} ${count(kind.count)}`,
              ),
            ),
          )
        : null,
      h(Button, { icon: 'graph', onClick: () => store.setTab('graph') }, 'Open graph'),
    ),
  )
}

const HERO_CSS = `
.dsh-loom-hero { display: grid; grid-template-columns: minmax(0, 1fr) 240px; gap: 16px; padding: 16px; border: 1px solid var(--dsw-alias-border-l1); border-radius: var(--loom-radius); background: var(--dsw-alias-bg-layer-1); }
.dsh-loom-hero-stage { position: relative; min-height: 360px; }
.dsh-loom-hero-canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
.dsh-loom-hero-svg { position: absolute; inset: 0; width: 100%; height: 100%; }
.dsh-loom-hero-label { position: absolute; top: 0; left: 0; display: flex; flex-direction: column; gap: 1px; pointer-events: none; white-space: nowrap; text-shadow: 0 1px 3px var(--dsw-alias-bg-base); }
.dsh-loom-hero-label[data-side="right"] { align-items: flex-start; }
.dsh-loom-hero-label[data-side="left"] { align-items: flex-end; }
.dsh-loom-hero-label-name { font-size: var(--loom-fs-micro); color: var(--dsw-alias-label-primary); }
.dsh-loom-hero-label-meta { font-size: var(--loom-fs-micro); color: var(--dsw-alias-label-secondary); }
.dsh-loom-hero-caption { position: absolute; left: 0; bottom: 0; display: flex; flex-direction: column; gap: 2px; }
.dsh-loom-hero-caption-title { font-size: var(--loom-fs-small); font-weight: 600; color: var(--dsw-alias-label-primary); }
.dsh-loom-hero-caption-meta { font-size: var(--loom-fs-micro); color: var(--dsw-alias-label-secondary); }
.dsh-loom-hero-rail { display: flex; flex-direction: column; gap: 10px; padding-left: 16px; border-left: 1px solid var(--dsw-alias-border-l1); }
.dsh-loom-hero-metric { display: flex; flex-direction: column; gap: 1px; }
.dsh-loom-hero-metric-label { font-size: var(--loom-fs-micro); text-transform: uppercase; letter-spacing: .06em; color: var(--dsw-alias-label-secondary); }
.dsh-loom-hero-metric-value { font-size: var(--loom-fs-title); font-weight: 600; color: var(--dsw-alias-label-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-loom-hero-metric-hint { font-size: var(--loom-fs-micro); color: var(--dsw-alias-label-secondary); }
.dsh-loom-hero-kinds { display: flex; flex-wrap: wrap; gap: 6px 10px; padding-top: 6px; border-top: 1px solid var(--dsw-alias-border-l1); }
.dsh-loom-hero-kind { display: inline-flex; align-items: center; gap: 5px; font-size: var(--loom-fs-micro); color: var(--dsw-alias-label-secondary); }
@media (max-width: 900px) {
  .dsh-loom-hero { grid-template-columns: minmax(0, 1fr); }
  .dsh-loom-hero-rail { padding-left: 0; border-left: none; border-top: 1px solid var(--dsw-alias-border-l1); padding-top: 12px; }
}
`
