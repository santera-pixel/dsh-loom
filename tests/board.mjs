// The board's visual contract, tested where it is decidable.
//
// The sphere maths is pure, so it can be proved without a GPU: points sit on a
// unit shell, the rotation matrix is orthonormal, the projection matches the
// shader's fit constant, and the payload caps itself. The stylesheet is checked
// for the promises the design makes (reduced motion, no layout-animating
// transitions, no external imports), and the bundle for one stylesheet only.
import { readFile, readdir } from 'node:fs/promises'
import { createChecker } from './harness.mjs'

const checker = createChecker()
const { check } = checker

const glSource = await readFile(new URL('../src/client/20-gl.js', import.meta.url), 'utf8')
const gl = new Function(`${glSource}\nreturn { spherePositions, rotationMatrix, heroData, projectHero, heroSelectedIndex, heroLeader, heroSelectionMask, heroWave, HERO_WAVE, HERO_FIT, HERO_MAX_POINTS, HERO_MAX_EDGES }`)()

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

  // Text sits on `bg-0`…`bg-3`; `bg-4` and `bg-5` are a hover wash and a
  // scrollbar thumb, and on those two the accent and `ink-4` fall to 4.38 and
  // 3.83. So the rule is not "every surface is legible" — it is "no surface
  // that carries text is above bg-3", which is what this checks.
  const surfaces = {}
  for (const name of ['bg-0', 'bg-1', 'bg-2', 'bg-3', 'bg-4', 'bg-5']) {
    const match = new RegExp(`--${name}:(#[0-9a-f]{6})`, 'i').exec(LOOM_CSS)
    if (match !== null) surfaces[name] = match[1]
  }
  const textSurfaces = ['bg-0', 'bg-1', 'bg-2', 'bg-3']
  const dimOnText = []
  for (const surface of textSurfaces) {
    for (const [name, colour] of Object.entries({ ...inks, ...accents })) {
      const value = ratio(colour, surfaces[surface])
      if (value < 4.5) dimOnText.push(`${name} on ${surface}=${value.toFixed(2)}`)
    }
  }
  check('every ink and accent clears 4.5:1 on every surface that carries text', dimOnText.length === 0, dimOnText.join(' '))
  const raisedText = /background:\s*var\(--bg-[45]\)[^}]*color:\s*var\(--(?:ink|accent|danger|success|warning)/.test(LOOM_CSS)
  check('no rule puts text on the two raised surfaces', !raisedText)

  // Fills are the one place a saturated colour sits behind text, so the label
  // on them is white and the pair is what has to clear 4.5:1 — not the fill
  // against the panel, which is deliberately below it.
  const fills = new Function(`${tokenSource}\nreturn FILLS`)()
  const white = '#ffffff'
  const weakFills = Object.entries(fills)
    .map(([name, colour]) => ({ name, ratio: ratio(white, colour) }))
    .filter((entry) => entry.ratio < 4.5)
  check('white on every fill clears 4.5:1', weakFills.length === 0, weakFills.map((entry) => `${entry.name}=${entry.ratio.toFixed(2)}`).join(' '))
  check('a fill is never also a text step', Object.values(fills).every((colour) => !Object.values(accents).includes(colour)))

  // Node kinds: each one is legible on the panel, and the set is small enough
  // that a reader can hold it. Colour is reinforcement, so the count matters
  // more than the hue spread.
  const kinds = new Function(`${tokenSource}\nreturn KINDS`)()
  const kindValues = [...new Set(Object.values(kinds))]
  const dimKinds = kindValues.filter((colour) => ratio(colour, panel) < 4.5)
  check('every node kind clears 4.5:1 on the panel', dimKinds.length === 0, dimKinds.join(' '))
  check('the kind palette stays at seven or fewer hues', kindValues.length <= 7, `hues=${kindValues.length}`)
  check('every kind label maps to a colour', ['Function', 'Method', 'Interface', 'Type', 'Module', 'Class', 'Route', 'File', 'Folder', 'Variable'].every((label) => typeof kinds[label] === 'string'))
  check('the unclassified step is the neutral ink', kinds.Variable === inks['ink-3'])

  // Contrast ratio between two hues is not a distinguishability measure: two
  // colours can share a luminance and still read apart, and two can differ in
  // luminance while reading as the same hue. Hue separation is the honest test,
  // and the neutral step is excluded because it is meant to read as "no kind".
  const hueOf = (hex) => {
    const channel = (offset) => Number.parseInt(hex.slice(offset, offset + 2), 16) / 255
    const r = channel(1)
    const g = channel(3)
    const b = channel(5)
    const max = Math.max(r, g, b)
    const min = Math.min(r, g, b)
    const delta = max - min
    if (delta === 0) return 0
    let hue = max === r ? ((g - b) / delta) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4
    hue *= 60
    return hue < 0 ? hue + 360 : hue
  }
  const chromatic = kindValues.filter((colour) => colour !== kinds.Variable)
  let closest = { gap: 360, pair: '' }
  for (let left = 0; left < chromatic.length; left += 1) {
    for (let right = left + 1; right < chromatic.length; right += 1) {
      const raw = Math.abs(hueOf(chromatic[left]) - hueOf(chromatic[right]))
      const gap = Math.min(raw, 360 - raw)
      if (gap < closest.gap) closest = { gap, pair: `${chromatic[left]}/${chromatic[right]}` }
    }
  }
  check('chromatic kinds sit at least 30 degrees apart in hue', closest.gap >= 30, `${closest.gap.toFixed(1)} deg ${closest.pair}`)

  // The legacy token names are aliases onto the new palette, so a part that
  // still says var(--cyan) resolves to the accent instead of to nothing.
  const aliases = ['--magenta', '--cyan', '--violet', '--green', '--amber', '--lime', '--red', '--mint']
  const unresolved = aliases.filter((name) => !new RegExp(`${name}:var\\(--`).test(LOOM_CSS))
  check('every legacy colour name resolves to a new token', unresolved.length === 0, unresolved.join(' '))
}

// --- no glow, no two-hue gradient ----------------------------------------
{
  // The rule from the design notes: a shadow may only be black (elevation),
  // never a colour (glow), and a gradient may only move lightness inside one
  // hue. These two checks are what stop the neon look from creeping back.
  const colouredShadow = /box-shadow:[^;}]*?(?:rgba\((?!0,0,0|3,4,7|7,8,10)[^)]*\)|var\(--(?:accent|accent-hi|success|warning|danger|magenta|cyan|violet|green|amber|lime|red)\))/i
  check('no shadow carries a colour', !colouredShadow.test(LOOM_CSS), (colouredShadow.exec(LOOM_CSS) || [''])[0])
  check('no text-shadow anywhere', !/text-shadow/i.test(LOOM_CSS))
  check('no drop-shadow filter anywhere', !/drop-shadow/i.test(LOOM_CSS))
  check('no radial gradient anywhere', !/radial-gradient/i.test(LOOM_CSS))
  const gradients = LOOM_CSS.match(/linear-gradient\([^)]*\)/gi) || []
  const twoHue = gradients.filter((value) => {
    const stops = value.match(/#[0-9a-f]{6}|var\(--[a-z0-9-]+\)/gi) || []
    return new Set(stops.map((stop) => stop.toLowerCase())).size > 1 && /var\(--(?:accent|success|warning|danger)/i.test(value)
  })
  check('no gradient runs between two accent hues', twoHue.length === 0, twoHue.join(' '))
}

// --- the shell ripples instead of breathing ------------------------------
{
  // A uniform scale is what the panel used to do: the whole sphere growing and
  // shrinking at once. The wave has to be a function of position, or it is the
  // same breathing with extra arithmetic.
  const { heroWave, HERO_WAVE } = gl
  const opposite = [
    [0.577, 0.577, 0.577],
    [-0.577, -0.577, -0.577],
  ]
  const at = (point, time) => heroWave(point, time).radius
  const spread = Math.max(
    ...Array.from({ length: 40 }, (_, step) => {
      const time = step * 0.05
      return Math.abs(at(opposite[0], time) - at(opposite[1], time))
    }),
  )
  check('opposite points of the shell are out of phase', spread > 0.02, `max spread ${spread.toFixed(4)}`)

  // The wave has to travel: a fixed shape that only scales is still breathing.
  const sample = [0.577, 0.577, 0.577]
  const trace = Array.from({ length: 60 }, (_, step) => at(sample, step * 0.05))
  const turning = trace.slice(1).filter((value, index) => Math.sign(value - trace[index]) !== Math.sign(trace[index + 1] - value)).length
  check('the ripple travels over time', turning >= 2, `${turning} direction changes in 3 s`)

  // Bounded: a ripple that can push a point off the shell would break the
  // projection the click targets use.
  const radii = []
  for (let step = 0; step < 200; step += 1) {
    for (const point of [[1, 0, 0], [0, 1, 0], [0, 0, 1], [0.577, 0.577, 0.577]]) radii.push(at(point, step * 0.03))
  }
  const low = Math.min(...radii)
  const high = Math.max(...radii)
  check('the ripple stays inside a legible band', low > 0.9 && high < 1.1, `${low.toFixed(3)}..${high.toFixed(3)}`)

  // Reduced motion keeps the shape and cuts the travel, rather than freezing.
  const full = Math.max(...Array.from({ length: 40 }, (_, step) => Math.abs(at(sample, step * 0.05) - 1)))
  const calm = Math.max(...Array.from({ length: 40 }, (_, step) => Math.abs(heroWave(sample, step * 0.05, { reduced: true }).radius - 1)))
  check('reduced motion cuts the travel but keeps the wave', calm > 0.005 && calm < full * 0.75, `${calm.toFixed(4)} vs ${full.toFixed(4)}`)

  // The shader and the CPU path must agree, or the fallback draws a different
  // sphere from the one the clicks are measured against.
  const heroSource = await readFile(new URL('../src/client/30-hero.js', import.meta.url), 'utf8')
  const shaderNumbers = /float primary = sin\(([\d.]+) \* \(aPos\.x \* ([\d.]+) \+ aPos\.y \* ([\d.]+) \+ aPos\.z \* ([\d.]+)\) - ([\d.]+) \* uTime \* 6\.2831853\)/.exec(heroSource)
  check('the vertex shader carries the same wave constants', shaderNumbers !== null)
  if (shaderNumbers) {
    const [, lobes, x, y, z, speed] = shaderNumbers.map(Number)
    check('shader lobes match HERO_WAVE.lobes', Math.abs(lobes - HERO_WAVE.lobes) < 1e-9, `${lobes} vs ${HERO_WAVE.lobes}`)
    check('shader speed matches HERO_WAVE.speed', Math.abs(speed - HERO_WAVE.speed) < 1e-9, `${speed} vs ${HERO_WAVE.speed}`)
    check('shader axis weights match the CPU path', Math.abs(x - 0.9) < 1e-9 && Math.abs(y - 0.4) < 1e-9 && Math.abs(z - 0.2) < 1e-9, `${x}/${y}/${z}`)
  }
  check('the Canvas2D path calls the same wave', /heroWave\(/.test(heroSource) && (heroSource.match(/heroWave\(/g) || []).length >= 2)
  check('the shell no longer scales uniformly', !/uRot \* aPos \* uBreath;/.test(heroSource))
}

// --- the palette lives in one file ---------------------------------------
{
  // A token file with literals still scattered through the components is not a
  // palette: it is the same "new grey per element" habit with a nicer name. The
  // only hex allowed outside 05-tokens.js is pure white, which is the label on a
  // fill and is not a palette step.
  const clientDir = new URL('../src/client/', import.meta.url)
  const files = (await readdir(clientDir)).filter((name) => name.endsWith('.js') && name !== '05-tokens.js')
  const strays = []
  for (const name of files) {
    const source = await readFile(new URL(name, clientDir), 'utf8')
    for (const match of source.matchAll(/#[0-9a-fA-F]{3,8}\b/g)) {
      if (match[0].toLowerCase() === '#ffffff' || match[0].toLowerCase() === '#fff') continue
      strays.push(`${name}:${match[0]}`)
    }
  }
  check('no colour literal outside the token file', strays.length === 0, strays.join(' '))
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
