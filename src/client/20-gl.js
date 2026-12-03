// Loom client — the sphere. A real WebGL2 point cloud with an additive hot
// core, twinkling shell nodes and a sparse edge lattice; Canvas2D draws the
// same geometry when WebGL2 is unavailable, and the caller can live with plain
// text when even a 2D context is missing.

const HERO_MAX_POINTS = 2200
const HERO_MAX_EDGES = 7000
// Node kinds, in the order the legend reads them. The colour is reinforcement:
// every point also carries its kind in the tooltip and the dossier, and the
// legend names each swatch, so a colour-blind reader loses nothing.
const KIND_ORDER = ['Function', 'Interface', 'Module', 'Class', 'Route', 'File', 'Variable']
const KIND_RGB = {
  Function: [0.486, 0.525, 0.910],
  Interface: [0.878, 0.424, 0.624],
  Module: [0.820, 0.604, 0.400],
  Class: [0.596, 0.765, 0.475],
  Route: [0.306, 0.788, 0.659],
  File: [0.380, 0.686, 0.937],
  Variable: [0.545, 0.576, 0.620],
}
// The neutral step: unclassified nodes and the dust layer both use it, so the
// shell never invents a hue it cannot name.
const KIND_NEUTRAL = KIND_RGB.Variable

/** Palette index for a node label; unknown labels fall to the neutral step. */
function kindIndexFor(label) {
  const index = KIND_ORDER.indexOf(String(label || ''))
  return index === -1 ? KIND_ORDER.length - 1 : index
}

/** Linear RGB triple for a node label, ready for a vertex attribute. */
function kindRgb(label) {
  return KIND_RGB[String(label || '')] || KIND_NEUTRAL
}
// Fraction of the viewport's half-height the unit sphere fills. The shader and
// the CPU projection both use it, so chips and clicks land on their points.
const HERO_FIT = 0.78
const HERO_GOLDEN = Math.PI * (3 - Math.sqrt(5))
// Radians per second of idle rotation: a full turn in about 18 seconds, fast
// enough to read as motion without making the sphere hard to click.
const HERO_SPIN_RATE = 0.35

// The shell's ripple. A uniform scale reads as breathing — the whole sphere
// growing and shrinking at once — which is what the panel used to do. These
// numbers make a wave travel across the surface instead: two sine bands on
// different axes, so opposite points of the shell are out of phase and the
// motion reads as a ripple crossing the sphere rather than a size change.
//
// The shader and the Canvas2D path both call heroWave(), so the two renderers
// displace the same point by the same amount.
const HERO_WAVE = Object.freeze({
  // Spatial frequency of the primary band, in radians per unit radius.
  lobes: 2.6,
  // Phase travel, in cycles per second. Slow enough to read as a swell.
  speed: 0.62,
  // Radial travel of the primary band, as a fraction of the unit radius.
  amp: 0.055,
  // A second, slower band on another axis, so the ripple never looks like a
  // single clean ring travelling one way.
  crossLobes: 3.64,
  crossSpeed: -0.41,
  crossAmp: 0.022,
  // How much the wave changes a point's size: crests read slightly larger, so
  // the ripple is legible even where the radial travel is edge-on.
  sizeAmp: 0.22,
  // Reduced motion keeps the shape and cuts the travel.
  reducedGain: 0.45,
})

/**
 * Radial displacement of one shell point at one moment.
 *
 * `point` is the unit-sphere position (the same value the vertex shader gets as
 * aPos), `time` is seconds. Returns the multiplier to apply to the radius, the
 * size multiplier, and the raw primary phase so callers can share it.
 */
function heroWave(point, time, options = {}) {
  const gain = options.reduced === true ? HERO_WAVE.reducedGain : 1
  const t = time
  const x = point[0]
  const y = point[1]
  const z = point[2]
  const primary = Math.sin(HERO_WAVE.lobes * (x * 0.9 + y * 0.4 + z * 0.2) - HERO_WAVE.speed * t * Math.PI * 2)
  const secondary = Math.sin(HERO_WAVE.crossLobes * (y * 0.8 - z * 0.6) - HERO_WAVE.crossSpeed * t * Math.PI * 2 + 1.7)
  const travel = (primary * HERO_WAVE.amp + secondary * HERO_WAVE.crossAmp) * gain
  return { radius: 1 + travel, size: 1 + primary * HERO_WAVE.sizeAmp * gain, phase: primary }
}

/** Does the platform ask for reduced motion? */
function prefersReducedMotion() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches === true
  } catch {
    return false
  }
}

/** Evenly-spaced points on a unit sphere (Fibonacci), plus a small jitter. */
function spherePositions(count) {
  const points = new Float32Array(Math.max(1, count) * 3)
  for (let index = 0; index < count; index += 1) {
    const y = 1 - (index / Math.max(1, count - 1)) * 2
    const radius = Math.sqrt(Math.max(0, 1 - y * y))
    const theta = HERO_GOLDEN * index
    const jitter = 1 + ((index * 37) % 97) / 97 * 0.03
    points[index * 3] = Math.cos(theta) * radius * jitter
    points[index * 3 + 1] = y * jitter
    points[index * 3 + 2] = Math.sin(theta) * radius * jitter
  }
  return points
}

/** Rotation matrix (column-major mat3) for yaw about Y then pitch about X. */
function rotationMatrix(yaw, pitch) {
  const cy = Math.cos(yaw)
  const sy = Math.sin(yaw)
  const cp = Math.cos(pitch)
  const sp = Math.sin(pitch)
  return new Float32Array([
    cy, sp * sy, -cp * sy,
    0, cp, sp,
    sy, -sp * cy, cp * cy,
  ])
}

/** Build the render payload from a graph slice. Pure, and unit-testable. */
function heroData(nodes, edges) {
  const limit = Math.min(nodes.length, HERO_MAX_POINTS)
  const positions = spherePositions(limit)
  const random = new Float32Array(limit)
  const kinds = new Float32Array(limit)
  // Per-point colour, three floats each: the shader reads it as a vertex
  // attribute so the kind palette needs no uniform-array indexing.
  const kindColours = new Float32Array(limit * 3)
  const indexById = new Map()
  const degrees = new Map()
  for (const edge of edges) {
    degrees.set(edge.from, (degrees.get(edge.from) || 0) + 1)
    degrees.set(edge.to, (degrees.get(edge.to) || 0) + 1)
  }
  // The busiest nodes sit inside the shell, closer to the core: the sphere reads
  // as a shell with a hot centre instead of an even coat of dots.
  for (let index = 0; index < limit; index += 1) {
    const node = nodes[index]
    indexById.set(node.id, index)
    random[index] = ((index * 53) % 89) / 89
    const degree = Math.min(1, (degrees.get(node.id) || 0) / 18)
    kinds[index] = degree
    const rgb = kindRgb(node.label)
    kindColours[index * 3] = rgb[0]
    kindColours[index * 3 + 1] = rgb[1]
    kindColours[index * 3 + 2] = rgb[2]
    const pull = 1 - degree * 0.34
    positions[index * 3] *= pull
    positions[index * 3 + 1] *= pull
    positions[index * 3 + 2] *= pull
  }
  // GL_LINES wants the two endpoints inline, not an index pair.
  const pairs = []
  for (const edge of edges) {
    const from = indexById.get(edge.from)
    const to = indexById.get(edge.to)
    if (from === undefined || to === undefined) continue
    pairs.push(from, to)
    if (pairs.length >= HERO_MAX_EDGES * 2) break
  }
  const edgePositions = new Float32Array(pairs.length * 3)
  for (let index = 0; index < pairs.length; index += 1) {
    const nodeIndex = pairs[index]
    edgePositions[index * 3] = positions[nodeIndex * 3]
    edgePositions[index * 3 + 1] = positions[nodeIndex * 3 + 1]
    edgePositions[index * 3 + 2] = positions[nodeIndex * 3 + 2]
  }
  // A faint dust layer makes the shell read as a sphere of light instead of a
  // few hundred dots: same geometry, much smaller and dimmer, never clickable.
  const dustCount = Math.min(1600, Math.max(500, limit))
  const dustPositions = spherePositions(dustCount)
  const dustRandom = new Float32Array(dustCount)
  const dustKinds = new Float32Array(dustCount)
  // Dust is unclassified by definition, so it carries the neutral step.
  const dustColours = new Float32Array(dustCount * 3)
  for (let index = 0; index < dustCount; index += 1) {
    dustColours[index * 3] = KIND_NEUTRAL[0]
    dustColours[index * 3 + 1] = KIND_NEUTRAL[1]
    dustColours[index * 3 + 2] = KIND_NEUTRAL[2]
  }
  for (let index = 0; index < dustCount; index += 1) {
    const spread = 1 + ((index * 71) % 101) / 101 * 0.16
    dustPositions[index * 3] *= spread
    dustPositions[index * 3 + 1] *= spread
    dustPositions[index * 3 + 2] *= spread
    dustRandom[index] = ((index * 41) % 83) / 83
  }

  const ranked = [...nodes.slice(0, limit)].sort(
    (left, right) => (degrees.get(right.id) || 0) - (degrees.get(left.id) || 0) || left.id.localeCompare(right.id),
  )
  const hubs = ranked.slice(0, 4).map((node) => ({
    id: node.id,
    name: node.name,
    label: node.label,
    degree: degrees.get(node.id) || 0,
  }))
  return {
    positions,
    random,
    kinds,
    kindColours,
    dustPositions,
    dustRandom,
    dustKinds,
    dustColours,
    dustCount,
    edgePositions,
    ids: nodes.slice(0, limit).map((node) => node.id),
    hubs,
    count: limit,
  }
}

/** Screen position of a unit-sphere point, matching the GL projection. */
function projectHero(point, matrix, zoom, aspect) {
  const x = point[0] * matrix[0] + point[1] * matrix[3] + point[2] * matrix[6]
  const y = point[0] * matrix[1] + point[1] * matrix[4] + point[2] * matrix[7]
  const z = point[0] * matrix[2] + point[1] * matrix[5] + point[2] * matrix[8]
  const depth = 1 + z * 0.35
  return { x: (x / depth / aspect) * zoom * HERO_FIT, y: (y / depth) * zoom * HERO_FIT, z, depth }
}

/** Index of the selected node inside the hero payload, or -1. */
function heroSelectedIndex(data, selectedId) {
  if (selectedId === undefined || selectedId === null || selectedId === '') return -1
  return data.ids.indexOf(selectedId)
}

/**
 * Clip-space line from the sphere's core to the selected node.
 *
 * The core is the origin of the point cloud, so the leader starts at (0,0) and
 * ends on the projected node — the same projection the shader uses, which is
 * what keeps the line attached while the sphere turns.
 */
function heroLeader(data, selectedId, matrix, zoom, aspect) {
  const index = heroSelectedIndex(data, selectedId)
  if (index < 0) return null
  const point = projectHero(
    [data.positions[index * 3], data.positions[index * 3 + 1], data.positions[index * 3 + 2]],
    matrix,
    zoom,
    aspect,
  )
  return { index, from: [0, 0], to: [point.x, point.y], depth: point.depth }
}

/** Per-point selection mask (1 on the selected node), for the bold marker. */
function heroSelectionMask(data, selectedId) {
  const mask = new Float32Array(data.count)
  const index = heroSelectedIndex(data, selectedId)
  if (index >= 0) mask[index] = 1
  return mask
}
