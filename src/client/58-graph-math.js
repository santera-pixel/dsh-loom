// Graph geometry: layout, camera, hit testing, and the 3D projector.
//
// Kept free of React and of the DOM so the numbers can be tested directly
// (tests/visual.mjs evaluates this file on its own). The renderer in
// 60-graph.js only paints what these functions return.

const GRAPH_MIN_ZOOM = 0.12
const GRAPH_MAX_ZOOM = 8
// Camera distance for the oblique view, in world units. Larger = flatter.
const GRAPH_PERSPECTIVE = 2400

/** Screen radius of a node; grows with the square root of the zoom, then clamps. */
function graphRadius(node, zoom) {
  const base = node.label === 'File' ? 3.2 : node.label === 'Project' ? 7 : node.label === 'Folder' ? 5.5 : 4.6
  return Math.max(2.5, Math.min(14, base * Math.sqrt(Math.max(GRAPH_MIN_ZOOM, zoom))))
}

/**
 * Force layout in world coordinates around the origin. Degree-weighted springs
 * pull hubs in, grid-bucketed repulsion keeps a large slice from collapsing,
 * and the result only depends on the node and edge order, so re-renders do not
 * drift.
 *
 * Repulsion compares each node with the nodes in its 3x3 grid neighbourhood
 * (capped, deterministic), not with every other node: 6,000 nodes cost
 * 6,000 x 48 x 30 instead of 6,000² x 40, which is the difference between a
 * fraction of a second and a frozen tab. Gravity keeps the cloud centred, and
 * a small deterministic wobble in the ring seed stops the layout from
 * preserving the seed's symmetry, without it a 700-node slice stays a ring.
 */
function layoutGraph(nodes, edges) {
  const count = nodes.length
  const positions = new Map()
  if (count === 0) return positions
  const radius = 40 + Math.sqrt(count) * 22
  nodes.forEach((node, index) => {
    const angle = (index / count) * Math.PI * 2
    const wobble = 1 + ((index * 37) % 100) / 400
    positions.set(node.id, {
      x: Math.cos(angle) * radius * wobble,
      y: Math.sin(angle) * radius * wobble,
      vx: 0,
      vy: 0,
    })
  })
  const degree = new Map()
  for (const edge of edges) {
    degree.set(edge.from, (degree.get(edge.from) || 0) + 1)
    degree.set(edge.to, (degree.get(edge.to) || 0) + 1)
  }
  // The iteration count buys separation, not correctness: at the 6,000-node
  // stress size the layout has to finish in about a second on a laptop, so it
  // trades the last few percent of spread for a budget that does not flake.
  const iterations = count > 4000 ? 22 : count > 2000 ? 30 : count > 250 ? 60 : 90
  const cell = 150
  const cap = 48
  for (let step = 0; step < iterations; step += 1) {
    const k = 1 - step / iterations
    // Bucket by position so only nearby pairs are compared.
    const buckets = new Map()
    for (let index = 0; index < count; index += 1) {
      const point = positions.get(nodes[index].id)
      const key = `${Math.floor(point.x / cell)}:${Math.floor(point.y / cell)}`
      const bucket = buckets.get(key)
      if (bucket === undefined) buckets.set(key, [index])
      else if (bucket.length < cap) bucket.push(index)
    }
    for (let index = 0; index < count; index += 1) {
      const pa = positions.get(nodes[index].id)
      const cellX = Math.floor(pa.x / cell)
      const cellY = Math.floor(pa.y / cell)
      for (let offsetX = -1; offsetX <= 1; offsetX += 1) {
        for (let offsetY = -1; offsetY <= 1; offsetY += 1) {
          const bucket = buckets.get(`${cellX + offsetX}:${cellY + offsetY}`)
          if (bucket === undefined) continue
          for (const other of bucket) {
            if (other <= index) continue
            const pb = positions.get(nodes[other].id)
            const dx = pa.x - pb.x
            const dy = pa.y - pb.y
            const distance = Math.sqrt(dx * dx + dy * dy) || 0.01
            if (distance > cell * 1.7) continue
            const push = (k * 1400) / (distance * distance)
            pa.x += (dx / distance) * push
            pa.y += (dy / distance) * push
            pb.x -= (dx / distance) * push
            pb.y -= (dy / distance) * push
          }
        }
      }
      const gravity = 0.012 * k
      pa.x -= pa.x * gravity
      pa.y -= pa.y * gravity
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
  // One disconnected file can sit far outside the mass; framing the raw
  // bounding box would then shrink the whole graph into a corner. Clamp the
  // tail to three median radii so fit-on-load frames the mass, not the straggler.
  const points = Array.from(positions.values())
  let centreX = 0
  let centreY = 0
  for (const point of points) {
    centreX += point.x
    centreY += point.y
  }
  centreX /= count
  centreY /= count
  const distances = points.map((point) => Math.hypot(point.x - centreX, point.y - centreY)).sort((left, right) => left - right)
  const median = distances[Math.floor(count / 2)] || 1
  const limit = Math.max(median * 3, 1)
  for (const point of points) {
    const dx = point.x - centreX
    const dy = point.y - centreY
    const distance = Math.hypot(dx, dy)
    if (distance > limit) {
      point.x = centreX + (dx / distance) * limit
      point.y = centreY + (dy / distance) * limit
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

/** The 2.5D camera: a 2D camera plus in-plane spin and a tilt toward the viewer. */
function graphView(camera, yaw, pitch) {
  return {
    k: camera.k,
    tx: camera.tx,
    ty: camera.ty,
    yaw,
    pitch,
    distance: GRAPH_PERSPECTIVE,
  }
}

/**
 * Project the layout through the oblique camera.
 *
 * yaw spins the plane inside its own surface; pitch tips the far edge away from
 * the viewer. At yaw = pitch = 0 and k = 1 this is the identity, which is what
 * makes the top view identical to the flat one: the same camera fields (k, tx,
 * ty), the same mapping. Depth (z) scales size and opacity, so far nodes are
 * smaller and fainter without becoming unreadable: labels keep a minimum alpha
 * of 0.62. The width and height arguments are accepted for call-site symmetry
 * with fitCamera; the camera itself carries the offset.
 */
function projectGraph(positions, view, width, height) {
  const projected = new Map()
  const cosYaw = Math.cos(view.yaw)
  const sinYaw = Math.sin(view.yaw)
  const cosPitch = Math.cos(view.pitch)
  const sinPitch = Math.sin(view.pitch)
  const distance = view.distance || GRAPH_PERSPECTIVE
  for (const [id, point] of positions) {
    const x = point.x * cosYaw - point.y * sinYaw
    const y = point.x * sinYaw + point.y * cosYaw
    const flatY = y * cosPitch
    // Screen y grows downward, so the top edge is the far one: negate.
    const z = -y * sinPitch
    const scale = distance / (distance + z)
    projected.set(id, {
      x: x * scale * view.k + view.tx,
      y: flatY * scale * view.k + view.ty,
      z,
      scale,
    })
  }
  return projected
}

/** Fit the oblique camera to the projected extent; at pitch 0 it equals fitCamera. */
function fitView(positions, view, width, height) {
  if (positions.size === 0) return { ...view, k: 1, tx: 0, ty: 0 }
  const probe = projectGraph(positions, { ...view, k: 1, tx: 0, ty: 0 }, width, height)
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (const point of probe.values()) {
    minX = Math.min(minX, point.x)
    maxX = Math.max(maxX, point.x)
    minY = Math.min(minY, point.y)
    maxY = Math.max(maxY, point.y)
  }
  const pad = 44
  const spanX = Math.max(1, maxX - minX)
  const spanY = Math.max(1, maxY - minY)
  const zoom = Math.max(GRAPH_MIN_ZOOM, Math.min((width - pad * 2) / spanX, (height - pad * 2) / spanY, 2.5))
  return {
    ...view,
    k: zoom,
    tx: width / 2 - ((minX + maxX) / 2) * zoom,
    ty: height / 2 - ((minY + maxY) / 2) * zoom,
  }
}

/** Projected node under a screen point (3D path), or undefined. */
function graphNodeAtProjected(nodes, projected, point, width, height) {
  let best
  let bestDistance = Infinity
  for (const node of nodes) {
    const position = projected.get(node.id)
    if (!position) continue
    if (position.x < -40 || position.y < -40 || position.x > width + 40 || position.y > height + 40) continue
    const distance = Math.hypot(point.x - position.x, point.y - position.y)
    const reach = Math.max(9, graphRadius(node, position.scale) + 4)
    if (distance <= reach && distance < bestDistance) {
      best = node
      bestDistance = distance
    }
  }
  return best
}

/**
 * Which labels to paint, and in what order.
 *
 * Two labels may not overlap: a name is about six pixels per character, so a
 * 28-character name is wider than the 76-pixel cell a one-per-cell rule would
 * reserve for it. Labels are placed as boxes in priority order (selected,
 * hovered, then the busiest hubs) and a box that touches a placed one is
 * dropped. The grid is only an index into the placed boxes, not the test.
 */
function visibleLabels(nodes, positions, camera, width, height, options = {}) {
  const cell = options.cell || 76
  const charWidth = options.charWidth || 6.4
  const boxHeight = options.boxHeight || 13
  const padding = options.padding === undefined ? 3 : options.padding
  const maxChars = options.maxChars || 28
  const grid = new Map()
  const out = []
  const rankOf = (node) => {
    if (node.id === options.selected) return 3
    if (node.id === options.hovered) return 2
    const bonus = options.priority instanceof Map ? options.priority.get(node.id) || 0 : 0
    return bonus > 0 ? 1 + bonus / 1000 : 0
  }
  const cellsOf = (box) => {
    const cells = []
    const first = Math.floor(box.left / cell)
    const last = Math.floor(box.right / cell)
    const from = Math.floor(box.top / cell)
    const to = Math.floor(box.bottom / cell)
    for (let column = first; column <= last; column += 1) {
      for (let row = from; row <= to; row += 1) cells.push(`${column}:${row}`)
    }
    return cells
  }
  const overlaps = (box) => {
    for (const key of cellsOf(box)) {
      const bucket = grid.get(key)
      if (bucket === undefined) continue
      for (const other of bucket) {
        if (box.left < other.right + padding && box.right + padding > other.left && box.top < other.bottom + padding && box.bottom + padding > other.top) return true
      }
    }
    return false
  }
  const remember = (box) => {
    for (const key of cellsOf(box)) {
      const bucket = grid.get(key)
      if (bucket === undefined) grid.set(key, [box])
      else bucket.push(box)
    }
  }
  const ranked = nodes.map((node, index) => ({ node, index }))
  ranked.sort((left, right) => rankOf(right.node) - rankOf(left.node) || left.index - right.index)
  for (const entry of ranked) {
    // `only` is how the zoomed-out view keeps hub names without turning the
    // canvas into a smear: hub labels go through the same collision test.
    if (options.only !== undefined && !options.only.has(entry.node.id) && entry.node.id !== options.selected && entry.node.id !== options.hovered) continue
    const point = positions.get(entry.node.id)
    if (!point) continue
    const x = point.x * camera.k + camera.tx
    const y = point.y * camera.k + camera.ty
    if (x < -60 || y < -12 || x > width + 60 || y > height + 12) continue
    const shown = Math.min(String(entry.node.name ?? '').length, maxChars)
    const textWidth = options.measure === undefined ? shown * charWidth : options.measure(entry.node)
    const box = {
      left: x + graphRadius(entry.node, camera.k) + 5,
      top: y - boxHeight / 2,
      bottom: y + boxHeight / 2,
    }
    box.right = box.left + textWidth
    if (overlaps(box)) continue
    remember(box)
    out.push({ node: entry.node, x, y })
  }
  return out
}
