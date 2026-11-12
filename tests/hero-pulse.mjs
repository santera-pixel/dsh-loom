// Pulse suite: the hero's beat is measured against the reference recording's
// numbers, not against taste. The model must breathe at ~0.58 Hz with unequal
// cycles, sharpen its attack with a second harmonic, collapse and shake while
// indexing, and expand back with one overshoot.
//
// The math lives in src/client/25-hero-pulse.js, which is pure, so it is
// evaluated here with no DOM and no React.

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createChecker } from './harness.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const source = readFileSync(join(root, 'src/client/25-hero-pulse.js'), 'utf8')
const model = new Function(`${source}
return { heroMotion, heroPulse, heroCollapse, heroRecover, HERO_PULSE }
`)()
const checker = createChecker()
const check = checker.check

const fps = 60
const step = 1 / fps

function sample(from, to, fn) {
  const out = []
  for (let t = from; t <= to + 1e-9; t += step) out.push({ t, value: fn(t) })
  return out
}

// --- the resting beat -------------------------------------------------------
const rest = sample(0, 12, (clock) => model.heroMotion(clock, { mode: 'idle' }))
const scales = rest.map((entry) => entry.value.scale)
const scaleSwing = Math.max(...scales) - Math.min(...scales)
check('the resting scale breathes visibly but stays calm', scaleSwing >= 0.04 && scaleSwing <= 0.1, `swing ${scaleSwing.toFixed(4)}`)
check('the resting scale never wanders far from 1', Math.max(...scales.map((value) => Math.abs(value - 1))) <= 0.055, `max ${Math.max(...scales.map((value) => Math.abs(value - 1))).toFixed(4)}`)

const glows = rest.map((entry) => entry.value.glow)
const glowSwing = Math.max(...glows) - Math.min(...glows)
check('the glow pulse is strong', glowSwing >= 0.55, `swing ${glowSwing.toFixed(3)}`)

// Peaks of the glow, on a smoothed curve: a linear pulse would space them
// evenly. The harmonic puts a shoulder on each rise, so raw local maxima also
// catch the shoulder; smoothing plus a 0.25 s prominence window counts beats.
const smoothed = glows.map((value, index) => {
  const window = glows.slice(Math.max(0, index - 2), Math.min(glows.length, index + 3))
  return window.reduce((sum, entry) => sum + entry, 0) / window.length
})
const peaks = []
for (let index = 1; index < smoothed.length - 1; index += 1) {
  const halfWindow = Math.round(0.25 * fps)
  const around = smoothed.slice(Math.max(0, index - halfWindow), Math.min(smoothed.length, index + halfWindow + 1))
  if (smoothed[index] >= Math.max(...around) && smoothed[index] > smoothed[index - 1]) peaks.push(rest[index].t)
}
check('the beat has at least four cycles in 12 s', peaks.length >= 4, `${peaks.length} peaks`)
const intervals = peaks.slice(1).map((value, index) => value - peaks[index])
const shortest = Math.min(...intervals)
const longest = Math.max(...intervals)
check('every cycle is between 1.4 s and 2.4 s', shortest >= 1.4 && longest <= 2.4, intervals.map((value) => value.toFixed(2)).join(', '))
check('the cycles are not identical (the beat drifts)', longest - shortest >= 0.06, `spread ${(longest - shortest).toFixed(3)} s`)

// A pure sine has a symmetric derivative distribution; the harmonic does not.
const derivative = []
for (let index = 1; index < glows.length; index += 1) derivative.push(glows[index] - glows[index - 1])
const mean = derivative.reduce((sum, value) => sum + value, 0) / derivative.length
const variance = derivative.reduce((sum, value) => sum + (value - mean) ** 2, 0) / derivative.length
const skew = derivative.reduce((sum, value) => sum + ((value - mean) / Math.sqrt(variance)) ** 3, 0) / derivative.length
check('the pulse is not a linear sine (skewed attack)', Math.abs(skew) >= 0.08, `skew ${skew.toFixed(3)}`)

const secondDifference = []
for (let index = 1; index < derivative.length; index += 1) secondDifference.push(derivative[index] - derivative[index - 1])
const secondSwing = Math.max(...secondDifference.map(Math.abs))
check('the curve has curvature (an eased attack, not a ramp)', secondSwing > 0, secondSwing.toExponential(2))

// --- indexing collapse ------------------------------------------------------
const collapseStart = model.heroMotion(0, { mode: 'indexing', since: 0 })
check('indexing starts at rest scale', Math.abs(collapseStart.scale - 1) <= 0.02, collapseStart.scale.toFixed(3))
const collapseMid = model.heroMotion(0.45, { mode: 'indexing', since: 0 })
const collapseEnd = model.heroMotion(0.9, { mode: 'indexing', since: 0 })
check('indexing shrinks the sphere', collapseMid.scale <= 0.72 && collapseEnd.scale <= 0.55, `mid ${collapseMid.scale.toFixed(3)} end ${collapseEnd.scale.toFixed(3)}`)
check('the collapse reports full chaos', collapseEnd.chaos === 1)
check('the collapsed size is smaller than the resting size', collapseEnd.size < 0.8, collapseEnd.size.toFixed(3))

const chaosWindow = sample(0.5, 1.2, (clock) => model.heroMotion(clock, { mode: 'indexing', since: 0 }).scale)
let rising = 0
let falling = 0
for (let index = 1; index < chaosWindow.length; index += 1) {
  const delta = chaosWindow[index].value - chaosWindow[index - 1].value
  if (delta > 1e-5) rising += 1
  if (delta < -1e-5) falling += 1
}
check('the collapse shakes in both directions', rising > 5 && falling > 5, `rising ${rising}, falling ${falling}`)

// --- recovery ---------------------------------------------------------------
const recovery = sample(0, 1.5, (clock) => model.heroMotion(clock, { mode: 'recovering', since: 0 }))
const recoveryScales = recovery.map((entry) => entry.value.scale)
const overshoot = Math.max(...recoveryScales)
check('recovery expands past rest (one overshoot)', overshoot >= 1.015 && overshoot <= 1.08, `peak ${overshoot.toFixed(3)}`)
check('recovery starts from the collapsed scale', Math.abs(recoveryScales[0] - model.HERO_PULSE.collapseScale) <= 0.01, recoveryScales[0].toFixed(3))
const settled = model.heroMotion(1.5, { mode: 'recovering', since: 0 })
check('recovery hands the sphere back to the resting beat', settled.mode === 'idle' && Math.abs(settled.scale - 1) <= 0.06, `${settled.mode} ${settled.scale.toFixed(3)}`)

// --- reduced motion ---------------------------------------------------------
const reducedRest = sample(0, 6, (clock) => model.heroMotion(clock, { mode: 'idle', reduced: true }))
const reducedSwing = Math.max(...reducedRest.map((entry) => entry.value.glow)) - Math.min(...reducedRest.map((entry) => entry.value.glow))
const normalSwing = Math.max(...sample(0, 6, (clock) => model.heroMotion(clock, { mode: 'idle' })).map((entry) => entry.value.glow)) - Math.min(...sample(0, 6, (clock) => model.heroMotion(clock, { mode: 'idle' })).map((entry) => entry.value.glow))
check('reduced motion keeps the beat but gentler', reducedSwing > 0.2 && reducedSwing < normalSwing, `reduced ${reducedSwing.toFixed(3)} vs normal ${normalSwing.toFixed(3)}`)

console.log(`hero-pulse: ${checker.passed} checks passed`)
if (checker.failures.length > 0) {
  for (const failure of checker.failures) console.error(`  FAIL ${failure.label}${failure.detail ? ` — ${failure.detail}` : ''}`)
  process.exit(1)
}
