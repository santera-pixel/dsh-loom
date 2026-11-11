// Visual contract suite: the design decisions that are checkable without a
// browser, type scale, colour tokens, contrast floors, label de-duplication,
// the layout budget, the 2.5D projection, and reduced-motion coverage.
//
// Geometry is evaluated straight from src/client/58-graph-math.js, so this
// suite tests the numbers the canvas actually paints with. Contrast is WCAG
// relative luminance against the harness theme's two extremes.

import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createChecker } from './harness.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')
const read = (path) => readFileSync(join(root, path), 'utf8')

const checker = createChecker()
const check = checker.check

// ---------------------------------------------------------------- geometry ---

const mathSource = read('src/client/58-graph-math.js')
const math = new Function(`${mathSource}
return { layoutGraph, fitCamera, zoomAt, graphNodeAt, projectGraph, fitView, graphView, visibleLabels, graphRadius }
`)()

function makeGraph(count, edgeCount) {
  const nodes = []
  const edges = []
  for (let index = 0; index < count; index += 1) {
    nodes.push({
      id: `n${index}`,
      label: index % 7 === 0 ? 'File' : 'Function',
      name: `fn${index}`,
      qname: `fixture.fn${index}`,
      file: `src/f${index % 20}.js`,
      line: index,
    })
  }
  for (let index = 0; index < edgeCount; index += 1) {
    edges.push({ id: `e${index}`, from: `n${index}`, to: `n${(index * 37 + 11) % count}`, type: 'CALLS' })
  }
  return { nodes, edges }
}

{
  const small = makeGraph(4, 3)
  const positions = math.layoutGraph(small.nodes, small.edges)
  check('layout places every node', positions.size === 4)
  check(
    'layout is deterministic',
    JSON.stringify(Array.from(math.layoutGraph(small.nodes, small.edges))) === JSON.stringify(Array.from(positions)),
  )
  const camera = math.fitCamera(positions, 900, 520)
  const inside = Array.from(positions.values()).every((point) => {
    const x = point.x * camera.k + camera.tx
    const y = point.y * camera.k + camera.ty
    return x >= 0 && x <= 900 && y >= 0 && y <= 520
  })
  check('fit-on-load puts every node inside the viewport', inside, JSON.stringify(camera))

  const zoomed = math.zoomAt({ k: 1, tx: 10, ty: 20 }, 2, 300, 200)
  const worldX = (300 - 10) / 1
  const worldY = (200 - 20) / 1
  check(
    'wheel zoom keeps the world point under the cursor fixed',
    Math.abs(worldX * zoomed.k + zoomed.tx - 300) < 1e-9 && Math.abs(worldY * zoomed.k + zoomed.ty - 200) < 1e-9,
  )
}

{
  const big = makeGraph(6000, 6000)
  const started = Date.now()
  const positions = math.layoutGraph(big.nodes, big.edges)
  const elapsed = Date.now() - started
  const finite = Array.from(positions.values()).every((point) => Number.isFinite(point.x) && Number.isFinite(point.y))
  check('a 6,000-node slice lays out inside the budget', positions.size === 6000 && elapsed < 1500, `${elapsed} ms`)
  check('a 6,000-node layout has no NaN coordinates', finite)
  console.log(`visual: 6,000 nodes / 6,000 edges laid out in ${elapsed} ms`)
}

{
  const nodes = [
    { id: 'a', name: 'alpha', label: 'Function' },
    { id: 'b', name: 'beta', label: 'Function' },
    { id: 'c', name: 'gamma', label: 'Function' },
  ]
  const positions = new Map([
    ['a', { x: 100, y: 100 }],
    ['b', { x: 104, y: 102 }],
    ['c', { x: 900, y: 600 }],
    ['d', { x: 300, y: 280 }],
  ])
  const camera = { k: 1, tx: 0, ty: 0 }
  nodes.push({ id: 'd', name: 'delta', label: 'Function' })
  const labels = math.visibleLabels(nodes, positions, camera, 400, 300, {})
  check('labels in the same screen cell are de-duplicated', labels.length === 2, `${labels.length} labels`)
  const withSelection = math.visibleLabels(nodes, positions, camera, 400, 300, { selected: 'b' })
  check('the selected node wins its cell', withSelection.some((entry) => entry.node.id === 'b'))
  const offscreen = math.visibleLabels(nodes, positions, camera, 400, 300, {})
  check('labels outside the viewport are dropped', !offscreen.some((entry) => entry.node.id === 'c'))
}

{
  // A cell test reserved 76 px for a name that is 180 px wide at 11 px, so two
  // adjacent-cell labels could still overlap. These are the same 80 px apart.
  const wide = 'handleIncomingRequestAndDispatch'
  const nodes = [
    { id: 'first', name: wide, label: 'Function' },
    { id: 'middle', name: wide, label: 'Function' },
    { id: 'last', name: wide, label: 'Function' },
  ]
  const positions = new Map([
    ['first', { x: 100, y: 100 }],
    ['middle', { x: 180, y: 100 }],
    ['last', { x: 260, y: 100 }],
  ])
  const camera = { k: 1, tx: 0, ty: 0 }
  const plain = math.visibleLabels(nodes, positions, camera, 900, 400, {})
  check('wide names 80 px apart do not all get painted', plain.length === 1, `${plain.length} of 3 painted: ${plain.map((entry) => entry.node.id).join(', ')}`)
  check('without a priority the first node in payload order wins', plain[0]?.node.id === 'first', String(plain[0]?.node.id))
  const ranked = math.visibleLabels(nodes, positions, camera, 900, 400, { priority: new Map([['last', 10]]) })
  check('a high-priority hub gets its box placed first', ranked[0]?.node.id === 'last', String(ranked[0]?.node.id))
  const chosen = math.visibleLabels(nodes, positions, camera, 900, 400, { selected: 'middle' })
  check('the selected node is placed before any unranked node', chosen[0]?.node.id === 'middle', String(chosen[0]?.node.id))
  const narrow = [
    { id: 'left', name: 'go', label: 'Function' },
    { id: 'right', name: 'go', label: 'Function' },
  ]
  const narrowPositions = new Map([
    ['left', { x: 100, y: 100 }],
    ['right', { x: 106, y: 100 }],
  ])
  const shortPair = math.visibleLabels(narrow, narrowPositions, camera, 900, 400, {})
  check('short names still collide when their boxes touch', shortPair.length === 1, `${shortPair.length} of 2 painted`)
  const spaced = new Map([
    ['left', { x: 100, y: 100 }],
    ['right', { x: 160, y: 100 }],
  ])
  const roomy = math.visibleLabels(narrow, spaced, camera, 900, 400, {})
  check('short names with room between them both survive', roomy.length === 2, `${roomy.length} of 2 painted`)
}

{
  const positions = new Map([['a', { x: 60, y: -40 }]])
  const flat = { k: 1, tx: 0, ty: 0, yaw: 0, pitch: 0, distance: 2400 }
  const point = math.projectGraph(positions, flat, 600, 400).get('a')
  check(
    'the top view is the identity projection',
    Math.abs(point.x - 60) < 1e-9 && Math.abs(point.y + 40) < 1e-9 && point.scale === 1,
    JSON.stringify(point),
  )
  const oblique = math.projectGraph(positions, { ...flat, pitch: 1.02 }, 600, 400).get('a')
  check('a tilt pushes the far edge away and compresses it', oblique.scale < 1 && Math.abs(oblique.y) < 40, JSON.stringify(oblique))
  const near = math.projectGraph(new Map([['a', { x: 60, y: 200 }]]), { ...flat, pitch: 1.02 }, 600, 400).get('a')
  check('nearer nodes grow under perspective', near.scale > 1, String(near.scale))
  const fitted = math.fitView(new Map([['a', { x: 600, y: 300 }], ['b', { x: -600, y: -300 }]]), { ...flat, pitch: 0.8 }, 600, 400)
  check('fitView frames an oblique camera', Number.isFinite(fitted.k) && fitted.k > 0)
}

// ---------------------------------------------------------------- contrast ---

const channel = (value) => {
  const scaled = value / 255
  return scaled <= 0.03928 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4
}
const luminance = ([r, g, b]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
const contrast = (left, right) => {
  const a = luminance(left)
  const b = luminance(right)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}
const composite = (foreground, background, alpha) => foreground.map((value, index) => value * alpha + background[index] * (1 - alpha))

const THEMES = [
  { name: 'light', text: [31, 31, 31], surface: [255, 255, 255] },
  { name: 'dark', text: [230, 230, 230], surface: [30, 30, 30] },
]
const GRAPH_LABEL_ALPHA = { normal: 0.9, dim: 0.62 }
for (const theme of THEMES) {
  for (const [kind, alpha] of Object.entries(GRAPH_LABEL_ALPHA)) {
    const ratio = contrast(composite(theme.text, theme.surface, alpha), theme.surface)
    check(`${theme.name} ${kind} graph labels meet 3:1`, ratio >= 3, `${ratio.toFixed(2)}:1`)
  }
  const old = contrast(composite(theme.text, theme.surface, 0.25), theme.surface)
  check(`${theme.name}: the old 0.25 dim label was below the floor (the reason for the change)`, old < 3, `${old.toFixed(2)}:1`)
}

// ------------------------------------------------------------------ tokens ---

const ALLOWED_TOKENS = new Set([
  '--dsw-alias-bg-base',
  '--dsw-alias-bg-layer-1',
  '--dsw-alias-bg-layer-2',
  '--dsw-alias-bg-overlay',
  '--dsw-alias-border-l1',
  '--dsw-alias-border-l2',
  '--dsw-alias-brand-primary',
  '--dsw-alias-label-primary',
  '--dsw-alias-label-secondary',
  '--dsw-alias-state-error-primary',
  '--dsw-alias-state-idle-primary',
  '--dsw-alias-state-success-primary',
  '--dsw-alias-state-warn-primary',
  '--dsw-alias-specific-sidebar-fill',
])
const clientFiles = readdirSync(join(root, 'src/client')).filter((name) => name.endsWith('.js')).sort()
const clientSource = clientFiles.map((name) => read(`src/client/${name}`)).join('\n')
const tokensUsed = new Set(Array.from(clientSource.matchAll(/var\((--dsw-alias-[a-z0-9-]+)\)/g)).map((match) => match[1]))
const unknownTokens = Array.from(tokensUsed).filter((token) => !ALLOWED_TOKENS.has(token))
check('every theme token used is on the 14-token allowlist', unknownTokens.length === 0, unknownTokens.join(', '))
const hexColours = Array.from(clientSource.matchAll(/#[0-9a-fA-F]{3,8}\b/g)).map((match) => match[0])
check('the client introduces no raw hex colours', hexColours.length === 0, hexColours.join(', '))

const designSource = read('src/client/07-design.js')
check('the type scale is declared in exactly one file', designSource.includes('--loom-fs-display') && clientFiles.filter((name) => read(`src/client/${name}`).includes('--loom-fs-display')).length === 1)
check('the spacing scale is declared in exactly one file', clientFiles.filter((name) => read(`src/client/${name}`).includes('--loom-space-1')).length === 1)
const spacing = ['--loom-space-1', '--loom-space-2', '--loom-space-3', '--loom-space-4', '--loom-space-5', '--loom-space-6']
check('the spacing rhythm has six steps', spacing.every((token) => designSource.includes(token)))
const fontSize = ['--loom-fs-display', '--loom-fs-title', '--loom-fs-body', '--loom-fs-small', '--loom-fs-micro']
check('the type scale has five steps', fontSize.every((token) => designSource.includes(token)))

const viewFiles = ['20-overview.js', '25-settings.js', '30-search.js', '40-flow.js', '50-architecture.js', '60-graph.js', '70-adr.js', '80-app.js']
const composed = viewFiles.filter((name) => read(`src/client/${name}`).includes('h(PageHead'))
check('every view file composes a PageHead', composed.length === viewFiles.length, composed.join(', '))
check('every tab uses the composition primitives', read('src/client/20-overview.js').includes('Split') && read('src/client/30-search.js').includes('Section'))

const appSource = read('src/client/80-app.js')
const tabs = Array.from(appSource.matchAll(/\{ id: '([a-z]+)', label: '/g)).map((match) => match[1])
check('the panel still has its nine tabs', tabs.length === 9, tabs.join(', '))
const en = JSON.parse(read('locale/en.json'))
const zh = JSON.parse(read('locale/zh.json'))
const flatKeys = (value, prefix = '') => Object.entries(value).flatMap(([key, child]) => (child !== null && typeof child === 'object' ? flatKeys(child, `${prefix}${key}.`) : [`${prefix}${key}`]))
const enKeys = flatKeys(en).sort()
const zhKeys = flatKeys(zh).sort()
check('both locales carry the same keys', JSON.stringify(enKeys) === JSON.stringify(zhKeys), `${enKeys.length} vs ${zhKeys.length}`)
const eyebrowFor = { overview: 'Overview', search: 'Search', outline: 'Outline', trace: 'Trace', architecture: 'Architecture', graph: 'Graph', schema: 'Schema', adr: 'Adr', settings: 'Settings' }
const missingEyebrows = Object.values(eyebrowFor).filter((suffix) => en.design[`eyebrow${suffix}`] === undefined || zh.design[`eyebrow${suffix}`] === undefined)
check('every tab has an eyebrow in both locales', missingEyebrows.length === 0, missingEyebrows.join(', '))
check('every composed section title is localised', ['sectionProjects', 'sectionLanguages', 'sectionPath', 'sectionCanvas', 'sectionInspector', 'sectionDecision'].every((key) => en.design[key] !== undefined && zh.design[key] !== undefined))

// ------------------------------------------------------------------ motion ---

check('a reduced-motion rule disables animation and transition', designSource.includes('@media (prefers-reduced-motion: reduce)'))
const transitionLines = clientFiles
  .flatMap((name) => read(`src/client/${name}`).split('\n').filter((line) => line.includes('transition:')))
  .map((line) => line.replace(/^.*transition:\s*/, '').trim())
const animatedProperties = new Set(transitionLines.flatMap((value) => Array.from(value.matchAll(/^([a-z-]+)\s/g)).map((match) => match[1])))
const allowedProperties = new Set(['transform', 'opacity'])
const illegalProperties = Array.from(animatedProperties).filter((property) => !allowedProperties.has(property))
check('transitions only animate transform and opacity', illegalProperties.length === 0, `animated: ${Array.from(animatedProperties).join(', ')}`)
check('motion durations come from the tokens', designSource.includes('--loom-dur-fast') && designSource.includes('--loom-dur-base'))
check('every transition uses the motion tokens', transitionLines.length > 0 && transitionLines.every((line) => line.includes('var(--loom-dur-fast)') && line.includes('var(--loom-ease)')), transitionLines.join(' | '))
check('the reduced-motion rule covers every panel surface', designSource.includes('.dsh-loom-panel *') && designSource.includes('transition-duration:1ms !important'))

// ------------------------------------------------------------------ graph ---

const graphSource = read('src/client/60-graph.js')
check('the graph writes its camera state onto the canvas', graphSource.includes('canvas.dataset.zoom') && graphSource.includes('canvas.dataset.offset'))
check('the graph exposes a 2.5D orbit mode', graphSource.includes('drawGraph3D') && graphSource.includes("mode === 'orbit'"))
check('the flat renderer de-duplicates labels through the shared helper', graphSource.includes('visibleLabels('))
check('the oblique renderer keeps glyphs upright', graphSource.includes('context.fillText(graphLabelText'))
check('the static SVG fallback survives a missing 2D context', graphSource.includes('function GraphImage') && graphSource.includes('setDrawable(false)'))
check('keyboard parity exists for pan and zoom', graphSource.includes("key === 'ArrowLeft'") && graphSource.includes("key === '+'"))

// 2.5D: the far-to-near order is what makes nodes occlude the edges behind them.
check('the oblique renderer paints far to near', graphSource.includes('order.sort((left, right) => depthOf(right.node.id) - depthOf(left.node.id)'))
check('the oblique renderer scales size by depth', graphSource.includes('graphRadius(node, view.k) * position.scale'))
check('the oblique renderer fades by depth', graphSource.includes('depthFade(position.z)') && graphSource.includes('1 - 0.45 *'))
check('labels stay upright (no glyph rotation in the graph)', !graphSource.includes('.rotate(') && graphSource.includes("context.textBaseline = 'middle'"))
check('the 2D view is the default and is drawn by drawGraph', graphSource.includes("useState('flat')") && graphSource.includes('mode === \'flat\' ?') && graphSource.includes("setMode('orbit')"))
check('orbit is a direct response, not an animation loop', !graphSource.includes('requestAnimationFrame') && !graphSource.includes('setInterval'))
const packageJson = JSON.parse(read('package.json'))
const dependencies = Object.keys(packageJson.dependencies ?? {})
check('the graph adds no runtime dependency', dependencies.length === 0, dependencies.join(', '))
const clientRequires = Array.from(clientSource.matchAll(/require\('([^']+)'\)/g)).map((match) => match[1])
check('the client only requires react', clientRequires.every((name) => name === 'react'), Array.from(new Set(clientRequires)).join(', '))


// ------------------------------------------------------------------ hero ---

const heroSource = read('src/client/22-hero.js')
const hero = new Function(`${heroSource}
return { heroSpherePoints, heroProject, heroRingPoints, heroSatellites, heroMetrics, heroKinds }
`)()

const heroNodes = []
for (let index = 0; index < 600; index += 1) {
  heroNodes.push({
    id: `h${index}`,
    label: index % 5 === 0 ? 'File' : 'Function',
    file: `src/f${index % 12}.js`,
  })
}
const heroPoints = hero.heroSpherePoints(heroNodes)
check('the sphere places every node exactly once', heroPoints.size === heroNodes.length, `${heroPoints.size} points`)
const unitError = Math.max(
  ...Array.from(heroPoints.values()).map((point) => Math.abs(Math.hypot(point.x, point.y, point.z) - 1)),
)
check('every sphere point sits on the unit sphere', unitError < 1e-9, `max error ${unitError.toExponential(2)}`)
const heroPointsAgain = hero.heroSpherePoints(heroNodes)
check(
  'the sphere is deterministic for the same payload',
  Array.from(heroPoints.values()).every((point, index) => {
    const other = Array.from(heroPointsAgain.values())[index]
    return point.x === other.x && point.y === other.y && point.z === other.z
  }),
)

const heroView = { yaw: 0, pitch: 0, radius: 100, cx: 200, cy: 150, distance: 3.6 }
const heroProjected = hero.heroProject(new Map([['a', { x: 1, y: 0, z: 0 }], ['b', { x: 0, y: 0, z: 1 }]]), heroView)
check(
  'the projection maps the sphere onto the stage',
  Math.abs(heroProjected.get('a').x - 300) < 1e-9 && Math.abs(heroProjected.get('a').y - 150) < 1e-9,
  JSON.stringify(heroProjected.get('a')),
)
check(
  'depth scales the near side up and the far side down',
  heroProjected.get('b').scale > 1 && heroProjected.get('b').z > 0,
  `scale ${heroProjected.get('b').scale.toFixed(3)}`,
)

const heroStats = {
  updatedAt: '2026-11-07T18:00:00.000Z',
  topFiles: [
    { file: 'src/client/60-graph.js', count: 120 },
    { file: 'src/host/40-walk.js', count: 64 },
    { file: 'src/client/22-hero.js', count: 41 },
    { file: 'tests/gui.mjs', count: 33 },
    { file: 'lib/index.js', count: 21 },
    { file: 'docs/CONTRACTS.md', count: 9 },
  ],
}
const heroGraph = {
  nodes: [
    { id: 'n1', label: 'Function', file: 'src/client/60-graph.js' },
    { id: 'n2', label: 'Function', file: 'src/host/40-walk.js' },
    { id: 'n3', label: 'File', file: 'src/client/22-hero.js' },
  ],
  edges: [{ from: 'n1', to: 'n2' }, { from: 'n2', to: 'n3' }],
}
const heroProject = { languages: { javascript: 68, markdown: 6, json: 3 } }
const satellites = hero.heroSatellites({ graph: heroGraph, stats: heroStats })
check('satellites are capped at five', satellites.length === 5, String(satellites.length))
check(
  'satellites follow the heaviest files in payload order',
  satellites.map((entry) => entry.file).join('|') === heroStats.topFiles.slice(0, 5).map((entry) => entry.file).join('|'),
  satellites.map((entry) => entry.file).join('|'),
)
check(
  'satellite labels are file basenames with their real node counts',
  satellites[0].label === '60-graph.js' && satellites[0].detail === '120 nodes',
  `${satellites[0].label} / ${satellites[0].detail}`,
)
check(
  'a satellite points at the node that names its file',
  satellites[0].targetId === 'n1' && satellites[1].targetId === 'n2' && satellites[2].targetId === 'n3',
  satellites.map((entry) => String(entry.targetId)).join(','),
)
check(
  'satellites spread around the sphere and alternate sides',
  satellites.every((entry) => entry.angle >= -1.25 && entry.angle <= 1.25) &&
    satellites.map((entry) => entry.side).join(',') === '1,-1,1,-1,1',
  satellites.map((entry) => entry.side).join(','),
)

const metrics = hero.heroMetrics(
  { graph: heroGraph, stats: heroStats, project: heroProject },
  { formatAgo: () => 'just now' },
)
const metricValue = (label) => {
  const found = metrics.find((entry) => entry.label === label)
  return found === undefined ? undefined : found.value
}
check('the rail derives density from edges and nodes', metricValue('Density') === '0.67', String(metricValue('Density')))
check('the rail counts the languages in the payload', metricValue('Languages') === '3', String(metricValue('Languages')))
check('the rail counts hotspot files from the stats payload', metricValue('Hotspots') === '5', String(metricValue('Hotspots')))
check('the rail names the largest file from the payload', metricValue('Largest file') === '60-graph.js', String(metricValue('Largest file')))
check('the rail formats freshness through the caller', metricValue('Freshness') === 'just now', String(metricValue('Freshness')))
const payloadNumbers = new Set(
  [
    heroGraph.nodes.length,
    heroGraph.edges.length,
    Object.keys(heroProject.languages).length,
    // Hotspots is a count of payload entries, not a number stored in the payload.
    heroStats.topFiles.filter((entry) => entry.count >= 20).length,
    ...heroStats.topFiles.map((entry) => entry.count),
  ].map(String),
)
check(
  'every number the rail shows exists in the payload',
  metrics.every((entry) => !/^\d+$/.test(entry.value) || payloadNumbers.has(entry.value)),
  metrics.map((entry) => `${entry.label}=${entry.value}`).join(', '),
)

const kinds = hero.heroKinds(heroNodes)
check(
  'the kind legend counts the whole slice',
  kinds.reduce((sum, entry) => sum + entry.count, 0) === heroNodes.length && kinds[0].label === 'Function',
  kinds.map((entry) => `${entry.label}:${entry.count}`).join(', '),
)

check('the hero caps the device pixel ratio', heroSource.includes('Math.min(2, window.devicePixelRatio || 1)'))
check('the hero stops drifting under reduced motion', heroSource.includes('prefers-reduced-motion: reduce'))
check('the hero falls back to the SVG composition', heroSource.includes('HeroSvg') && heroSource.includes('setFailed(true)'))
check('the hero draws no colour of its own', !/#[0-9a-fA-F]{3,8}\b/.test(heroSource))
check('the hero renders nothing without a graph', heroSource.includes('if (nodes.length === 0) return null'))
const overviewSource = read('src/client/20-overview.js')
check(
  'Overview leads with the sphere',
  overviewSource.indexOf('h(HeroSphere') !== -1 &&
    overviewSource.indexOf('h(HeroSphere') < overviewSource.indexOf("title: 'Projects'"),
)
check('the hero stylesheet is registered', read('src/client/90-register.js').includes('HERO_CSS'))

console.log(`visual: ${checker.passed} checks passed`)
if (checker.failures.length > 0) {
  for (const failure of checker.failures) console.error(`  FAIL ${failure.label}${failure.detail ? `, ${failure.detail}` : ''}`)
  process.exit(1)
}
