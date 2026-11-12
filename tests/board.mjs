// The board's visual contract, tested where it is decidable.
//
// The sphere maths is pure, so it can be proved without a GPU: points sit on a
// unit shell, the rotation matrix is orthonormal, the projection matches the
// shader's fit constant, and the payload caps itself. The stylesheet is checked
// for the promises the design makes (reduced motion, no layout-animating
// transitions, no external imports), and the bundle for one stylesheet only.
import { readFile } from 'node:fs/promises'
import { createChecker } from './harness.mjs'

const checker = createChecker()
const { check } = checker

const glSource = await readFile(new URL('../src/client/20-gl.js', import.meta.url), 'utf8')
const gl = new Function(`${glSource}\nreturn { spherePositions, rotationMatrix, heroData, projectHero, heroSelectedIndex, heroLeader, heroSelectionMask, HERO_FIT, HERO_MAX_POINTS, HERO_MAX_EDGES }`)()

const tokenSource = await readFile(new URL('../src/client/05-tokens.js', import.meta.url), 'utf8')
const LOOM_CSS = new Function(`${tokenSource}\nreturn LOOM_CSS`)()

// --- shell geometry -------------------------------------------------------
{
  const points = gl.spherePositions(400)
  check('shell is three floats per point', points.length === 1200)
  let onShell = 0
  let min = Infinity
  let max = 0
  for (let index = 0; index < 400; index += 1) {
    const x = points[index * 3]
    const y = points[index * 3 + 1]
    const z = points[index * 3 + 2]
    const radius = Math.sqrt(x * x + y * y + z * z)
    if (radius > 0.97 && radius < 1.04) onShell += 1
    min = Math.min(min, radius)
    max = Math.max(max, radius)
  }
  check('every point hugs the unit shell', onShell === 400, `shell=${onShell} min=${min.toFixed(3)} max=${max.toFixed(3)}`)
  const again = gl.spherePositions(400)
  check('layout is deterministic', points.every((value, index) => value === again[index]))
  const ids = new Set()
  for (let index = 0; index < 400; index += 1) ids.add(`${points[index * 3].toFixed(4)},${points[index * 3 + 1].toFixed(4)}`)
  check('points do not collapse', ids.size > 390, `distinct=${ids.size}`)
}

// --- rotation -------------------------------------------------------------
{
  const matrix = gl.rotationMatrix(0.9, -0.4)
  const at = (row, column) => matrix[column * 3 + row]
  let orthonormal = true
  for (let row = 0; row < 3; row += 1) {
    for (let column = 0; column < 3; column += 1) {
      const sum = at(0, row) * at(0, column) + at(1, row) * at(1, column) + at(2, row) * at(2, column)
      const expected = row === column ? 1 : 0
      if (Math.abs(sum - expected) > 1e-6) orthonormal = false
    }
  }
  check('matrix is orthonormal', orthonormal)
  const identity = gl.rotationMatrix(0, 0)
  check('zero rotation is the identity', [1, 0, 0, 0, 1, 0, 0, 0, 1].every((value, index) => Math.abs(identity[index] - value) < 1e-6))
}

// --- projection matches the shader ---------------------------------------
{
  const matrix = gl.rotationMatrix(0, 0)
  const aspect = 2.4
  const front = gl.projectHero([0, 0.5, 0], matrix, 1, aspect)
  check('fit constant is a sane fraction', gl.HERO_FIT > 0.4 && gl.HERO_FIT < 1, `fit=${gl.HERO_FIT}`)
  check('y is scaled by the fit constant', Math.abs(front.y - 0.5 * gl.HERO_FIT) < 1e-6, `y=${front.y}`)
  check('x is divided by aspect', Math.abs(front.x - (0 / 1 / aspect) * gl.HERO_FIT) < 1e-9)
  const side = gl.projectHero([0.5, 0, 0], matrix, 1, aspect)
  check('x collapses on a wide canvas', Math.abs(side.x - 0.5 * gl.HERO_FIT / aspect) < 1e-6, `x=${side.x}`)
  const back = gl.projectHero([0, 0, 1], matrix, 1, aspect)
  const near = gl.projectHero([0, 0, -1], matrix, 1, aspect)
  check('depth foreshortens the far side', Math.abs(back.depth) > Math.abs(near.depth) && Math.abs(back.y) === 0)
  check('zoom scales the projection', Math.abs(gl.projectHero([0, 0.5, 0], matrix, 1.5, aspect).y - 0.5 * gl.HERO_FIT * 1.5) < 1e-6)
}

// --- payload --------------------------------------------------------------
{
  const nodes = []
  for (let index = 0; index < 40; index += 1) nodes.push({ id: `n${index}`, name: `n${index}`, label: index % 3 === 0 ? 'Function' : 'File' })
  const edges = []
  for (let index = 1; index < 40; index += 1) {
    edges.push({ from: `n${index}`, to: 'n0', type: 'CALLS' })
    if (index % 4 === 0) edges.push({ from: `n${index}`, to: `n${index - 1}`, type: 'CALLS' })
  }
  edges.push({ from: 'n1', to: 'ghost', type: 'CALLS' })
  const data = gl.heroData(nodes, edges)
  check('payload counts the slice', data.count === 40 && data.positions.length === 120)
  check('kinds are normalised', data.kinds.every((value) => value >= 0 && value <= 1))
  check('hubs are the busiest, most first', data.hubs[0].id === 'n0' && data.hubs.length === 4)
  check('hubs are ordered by degree', data.hubs.every((hub, index) => index === 0 || data.hubs[index - 1].degree >= hub.degree))
  check('edges expand to endpoints', data.edgePositions.length % 3 === 0 && data.edgePositions.length > 0)
  const first = data.edgePositions
  let matched = 0
  for (let index = 0; index < first.length / 3; index += 1) {
    for (let point = 0; point < data.count; point += 1) {
      if (Math.abs(first[index * 3] - data.positions[point * 3]) < 1e-6 &&
        Math.abs(first[index * 3 + 1] - data.positions[point * 3 + 1]) < 1e-6 &&
        Math.abs(first[index * 3 + 2] - data.positions[point * 3 + 2]) < 1e-6) {
        matched += 1
        break
      }
    }
  }
  check('every edge endpoint is a real point', matched === first.length / 3, `matched=${matched}/${first.length / 3}`)
  const many = []
  for (let index = 0; index < gl.HERO_MAX_POINTS + 500; index += 1) many.push({ id: `m${index}`, name: `m${index}`, label: 'File' })
  check('payload respects the point cap', gl.heroData(many, []).count === gl.HERO_MAX_POINTS)
}

// --- selection: bold marker + leader to the node -------------------------
{
  const nodes = []
  for (let index = 0; index < 12; index += 1) nodes.push({ id: `s${index}`, name: `s${index}`, label: 'Function' })
  const data = gl.heroData(nodes, [])
  const mask = gl.heroSelectionMask(data, 's7')
  check('selection mask marks exactly the selected point', mask.length === data.count && mask[7] === 1 && mask.reduce((sum, value) => sum + value, 0) === 1)
  check('no selection means an empty mask', gl.heroSelectionMask(data, '').every((value) => value === 0))
  check('an unknown id selects nothing', gl.heroSelectedIndex(data, 'ghost') === -1)

  const matrix = gl.rotationMatrix(0.4, 0.2)
  const leader = gl.heroLeader(data, 's7', matrix, 1, 1.6)
  const point = gl.projectHero([data.positions[7 * 3], data.positions[7 * 3 + 1], data.positions[7 * 3 + 2]], matrix, 1, 1.6)
  check('leader starts at the core', leader !== null && leader.from[0] === 0 && leader.from[1] === 0)
  check('leader ends on the projected node', leader !== null && Math.abs(leader.to[0] - point.x) < 1e-9 && Math.abs(leader.to[1] - point.y) < 1e-9)
  check('leader follows the rotation', Math.abs(gl.heroLeader(data, 's7', gl.rotationMatrix(1.9, 0.2), 1, 1.6).to[0] - point.x) > 1e-3)
  check('no selection means no leader', gl.heroLeader(data, '', matrix, 1, 1.6) === null)
}

// --- stylesheet promises -------------------------------------------------
{
  check('stylesheet is one string', typeof LOOM_CSS === 'string' && LOOM_CSS.length > 4000)
  check('dark board surface', LOOM_CSS.includes('--panel:#0b0d12') || LOOM_CSS.includes('--panel: #0b0d12'))
  check('reduced motion is honoured', LOOM_CSS.includes('prefers-reduced-motion'))
  check('no external imports', !/@import|url\(['"]?https?:/i.test(LOOM_CSS))
  const transitions = [...LOOM_CSS.matchAll(/transition:\s*([^;}]+)/g)].map((match) => match[1])
  check('there are transitions to audit', transitions.length > 0)
  check('transitions never animate layout', transitions.every((line) => !/\b(width|height|top|left|right|bottom|margin|padding|font-size)\b/.test(line)), transitions.filter((line) => /\b(width|height|top|left|margin|padding)\b/.test(line)).join(' | '))
  check('motion durations stay short', [...LOOM_CSS.matchAll(/(\d+)ms/g)].every((match) => Number(match[1]) <= 900))
}

// --- palette contrast -----------------------------------------------------
{
  const accents = new Function(`${tokenSource}\nreturn ACCENTS`)()
  const panel = /--panel:(#[0-9a-f]{6})/i.exec(LOOM_CSS)[1]
  const inks = {}
  for (const name of ['ink', 'ink-2', 'ink-3']) {
    const match = new RegExp(`--${name}:(#[0-9a-f]{6})`, 'i').exec(LOOM_CSS)
    if (match !== null) inks[name] = match[1]
  }
  const channel = (value) => {
    const scaled = value / 255
    return scaled <= 0.03928 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4
  }
  const luminance = (hex) => {
    const number = Number.parseInt(hex.slice(1), 16)
    return 0.2126 * channel((number >> 16) & 255) + 0.7152 * channel((number >> 8) & 255) + 0.0722 * channel(number & 255)
  }
  const ratio = (left, right) => {
    const a = luminance(left)
    const b = luminance(right)
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
  }
  const failing = Object.entries({ ...inks, ...accents })
    .map(([name, colour]) => ({ name, ratio: ratio(colour, panel) }))
    .filter((entry) => entry.ratio < 4.5)
  check('every ink and accent clears 4.5:1 on the board surface', failing.length === 0, failing.map((entry) => `${entry.name}=${entry.ratio.toFixed(2)}`).join(' '))
  check('metadata ink is the quietest text that still passes', ratio(inks['ink-3'], panel) >= 4.5 && ratio(inks['ink-3'], panel) < ratio(inks['ink-2'], panel))
  check('the three ink steps are distinct', new Set(Object.values(inks)).size === 3)
}

// --- the bundle ships one sheet -----------------------------------------
{
  const bundle = await readFile(new URL('../lib/client.js', import.meta.url), 'utf8')
  const injections = bundle.split('data-plugin').length - 1
  check('one stylesheet injection', injections === 1, `injections=${injections}`)
  check('bundle names all three renderers', bundle.includes('webgl2') && bundle.includes('canvas2d'))
}

console.log(`board: ${checker.passed} checks passed`)
if (checker.failures.length > 0) {
  for (const failure of checker.failures) console.error(`FAIL ${failure.label}${failure.detail ? ` — ${failure.detail}` : ''}`)
  process.exitCode = 1
}
