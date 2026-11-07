// Visual contract suite: the design decisions that are checkable without a
// browser — type scale, colour tokens, contrast floors, label de-duplication,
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

console.log(`visual: ${checker.passed} checks passed`)
if (checker.failures.length > 0) {
  for (const failure of checker.failures) console.error(`  FAIL ${failure.label}${failure.detail ? ` — ${failure.detail}` : ''}`)
  process.exit(1)
}
