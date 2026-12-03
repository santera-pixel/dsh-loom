// Motion suite: the hero sphere is the product's centrepiece, so its rotation is
// measured in a real browser rather than argued from source.
//
// Chromium is driven over CDP: load the preview page, read the live camera from
// the canvas dataset twice with a real gap, then press the paused state and
// confirm it stops. Skips (exit 0, loud message) when no browser is present.

import { spawn } from 'node:child_process'
import { existsSync, readdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { createChecker } from './harness.mjs'

const here = resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
const previewDir = join(here, 'docs', 'preview')
const preview = join(previewDir, 'index.html')

function findChrome() {
  if (process.env.LOOM_CHROME !== undefined && existsSync(process.env.LOOM_CHROME)) return process.env.LOOM_CHROME
  const cache = join(homedir(), 'AppData', 'Local', 'ms-playwright')
  if (existsSync(cache)) {
    for (const name of readdirSync(cache).filter((entry) => entry.startsWith('chromium')).sort().reverse()) {
      const dir = join(cache, name)
      for (const candidate of [join(dir, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe'), join(dir, 'chrome-win64', 'chrome.exe')]) {
        if (existsSync(candidate)) return candidate
      }
    }
  }
  return undefined
}

const chrome = findChrome()
if (chrome === undefined || !existsSync(preview)) {
  console.log(`sphere-motion: skipped (${chrome === undefined ? 'no Chromium; set LOOM_CHROME' : 'no docs/preview; run node scripts/preview.mjs . docs/preview first'})`)
  process.exit(0)
}

const checker = createChecker()
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
const port = 9345
const profile = join(here, '.tmp-sphere-profile')
// Start from a clean profile every run. The panel persists the sphere's spin
// toggle in localStorage (loom.prefs.v1), so a previous run that died before
// its cleanup left "spin off" behind and this suite then measured a paused
// sphere. Clearing only in `finally` is not enough: the failure mode is exactly
// the run that never reaches `finally`.
rmSync(profile, { recursive: true, force: true })
const child = spawn(chrome, [
  '--headless=new',
  `--remote-debugging-port=${port}`,
  `--user-data-dir=${profile}`,
  '--no-first-run',
  '--use-gl=angle',
  '--use-angle=swiftshader',
  '--window-size=1400,880',
  'about:blank',
], { stdio: ['ignore', 'ignore', 'ignore'] })

let socket = null
try {
  const getJson = async (path, method = 'GET') => {
    for (let attempt = 0; attempt < 120; attempt += 1) {
      try {
        const response = await fetch(`http://127.0.0.1:${port}${path}`, { method })
        if (response.ok) return await response.json()
      } catch {
        // not up yet
      }
      await sleep(100)
    }
    throw new Error(`devtools did not answer ${method} ${path}`)
  }

  await getJson('/json/version')
  const target = await getJson(`/json/new?${encodeURIComponent(pathToFileURL(preview).href)}`, 'PUT')
  socket = new WebSocket(target.webSocketDebuggerUrl)
  let nextId = 0
  const pending = new Map()
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data)
    const resolvePromise = pending.get(message.id)
    if (resolvePromise !== undefined) pending.delete(message.id)
    if (resolvePromise !== undefined) resolvePromise(message)
  })
  await new Promise((done) => socket.addEventListener('open', done))
  const send = (method, params = {}) => new Promise((done) => {
    const id = ++nextId
    pending.set(id, done)
    socket.send(JSON.stringify({ id, method, params }))
  })
  const evaluate = async (expression) => {
    const reply = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    return reply.result?.result?.value
  }

  const readCanvas = "(() => { const c = document.querySelector('.loom-hero canvas'); return c === null ? null : { yaw: Number(c.dataset.yaw), animating: c.dataset.animating, renderer: c.dataset.renderer, pulse: Number(c.dataset.pulse), glow: Number(c.dataset.glow), mode: c.dataset.mode, chaos: Number(c.dataset.chaos), wave: Number(c.dataset.wave), waveOpposite: Number(c.dataset.waveOpposite) } })()"
  await sleep(2600)
  const first = await evaluate(readCanvas)
  checker.check('the hero mounted', first !== null)
  checker.check('the hero uses a rendered canvas (not the text state)', first !== null && first.renderer !== 'text', `renderer=${first && first.renderer}`)
  checker.check('the loop reports itself animating', first !== null && first.animating === '1', `animating=${first && first.animating}`)

  await sleep(1400)
  const second = await evaluate(readCanvas)
  const delta = (second === null || first === null) ? 0 : second.yaw - first.yaw
  checker.check('the sphere rotates over 1.4 s', delta > 0.02, `yaw ${first && first.yaw} -> ${second && second.yaw} (delta ${delta.toFixed(3)})`)
  console.log(`sphere-motion: yaw delta ${delta.toFixed(3)} rad in 1.4 s with renderer=${first && first.renderer}`)

  // The pulse is written to the canvas dataset every frame, so it can be
  // measured from the live renderer rather than from the math module.
  //
  // The beat is 0.58 Hz (1.72 s per cycle). The old 2.5 s window covered 1.48
  // cycles, which from a peak start contains exactly one trough, so "it turns
  // over" could never see two turns and failed on every run. Four seconds
  // covers 2.3 cycles from any phase.
  const pulses = []
  for (let index = 0; index < 48; index += 1) {
    pulses.push(await evaluate(readCanvas))
    await sleep(85)
  }
  const usable = pulses.filter((entry) => entry !== null)
  const values = usable.map((entry) => entry.pulse)
  checker.check('the renderer reports a pulse every frame', usable.length >= 25 && values.every((value) => Number.isFinite(value)), `${usable.length} samples`)
  const pulseSwing = values.length > 0 ? Math.max(...values) - Math.min(...values) : 0
  checker.check('the sphere pulses over 4 s', pulseSwing >= 0.02, `scale swing ${pulseSwing.toFixed(4)}`)
  const glowValues = usable.map((entry) => entry.glow)
  let turns = 0
  for (let index = 2; index < glowValues.length; index += 1) {
    if (Math.sign(glowValues[index] - glowValues[index - 1]) !== Math.sign(glowValues[index - 1] - glowValues[index - 2])) turns += 1
  }
  checker.check('the pulse turns over instead of ramping', turns >= 2, `${turns} direction changes in glow: ${glowValues.map((value) => value.toFixed(2)).join(' ')}`)
  checker.check('the glow swings over 4 s', Math.max(...glowValues) - Math.min(...glowValues) >= 0.3, `glow swing ${(Math.max(...glowValues) - Math.min(...glowValues)).toFixed(3)}`)
  checker.check('the resting mode is reported', usable.every((entry) => entry.mode === 'idle'), usable.map((entry) => entry.mode).slice(0, 3).join(','))

  // The shell has to ripple, not breathe. A uniform scale moves every point by
  // the same factor, so two antipodal probes would always report the same
  // radius; a travelling wave puts them out of phase. Measured from the live
  // renderer, not from the math module, so a shader that ignores uWave fails.
  const waveValues = usable.map((entry) => entry.wave)
  const oppositeValues = usable.map((entry) => entry.waveOpposite)
  checker.check('the renderer reports the wave every frame', usable.length >= 25 && waveValues.every((value) => Number.isFinite(value) && value > 0), `${usable.length} samples`)
  const waveSwing = waveValues.length > 0 ? Math.max(...waveValues) - Math.min(...waveValues) : 0
  checker.check('the shell ripples over 4 s', waveSwing >= 0.02, `radius swing ${waveSwing.toFixed(4)}`)
  const phaseGap = Math.max(...waveValues.map((value, index) => Math.abs(value - oppositeValues[index])))
  checker.check('opposite points of the shell are out of phase', phaseGap >= 0.02, `max gap ${phaseGap.toFixed(4)}`)
  const samePhase = waveValues.every((value, index) => Math.abs(value - oppositeValues[index]) < 0.001)
  checker.check('the shell is not scaling uniformly', samePhase === false, samePhase ? 'both probes moved together' : 'probes diverge')
  console.log(`sphere-motion: pulse swing ${pulseSwing.toFixed(4)} scale, ${turns} direction changes in 4 s`)
  console.log(`sphere-motion: ripple swing ${waveSwing.toFixed(4)} radius, antipodal gap ${phaseGap.toFixed(4)} over ${waveValues.length} samples`)

  // Pause via the real control, then confirm the camera stops.
  const clicked = await evaluate("(() => { const b = Array.from(document.querySelectorAll('.loom-hero-controls button')).find((el) => (el.textContent || '').trim() === 'spin on'); if (b === undefined) return false; b.click(); return true })()")
  checker.check('the spin control is reachable', clicked === true)
  await sleep(300)
  const pausedA = await evaluate(readCanvas)
  await sleep(900)
  const pausedB = await evaluate(readCanvas)
  const drift = (pausedA === null || pausedB === null) ? -1 : pausedB.yaw - pausedA.yaw
  checker.check('pausing stops the rotation', drift >= 0 && drift < 0.01, `drift ${drift.toFixed(4)}`)
  checker.check('the paused state is reported', pausedB !== null && pausedB.animating === '0', `animating=${pausedB && pausedB.animating}`)

  // An indexing run collapses the sphere. ?indexing=1 makes the captured
  // project answer like a run in flight, so this is the real component path.
  //
  // Poll instead of sleeping a fixed time: the collapse is timed from the
  // renderer's first frame after the reload, and a fixed 3.2 s wait measured
  // whatever the page-load happened to leave (0.96 scale, 0.48 chaos on a slow
  // load). Chaos reaches 1 at 0.45 s but the shrink only finishes at 0.9 s, so
  // wait for both: the collapsed state is stable once the shrink is complete.
  const indexingUrl = new URL(pathToFileURL(preview).href)
  indexingUrl.searchParams.set('indexing', '1')
  await evaluate(`location.href = ${JSON.stringify(indexingUrl.href)}`)
  let collapsed = null
  for (let attempt = 0; attempt < 120; attempt += 1) {
    await sleep(100)
    let sample = null
    try {
      sample = await evaluate(readCanvas)
    } catch {
      continue // the navigation tore down the old context
    }
    if (sample !== null && sample.mode === 'indexing') {
      collapsed = sample
      if (sample.chaos >= 0.9 && sample.pulse <= 0.62) break
    }
  }
  checker.check('an indexing run is reported to the hero', collapsed !== null && collapsed.mode === 'indexing', `mode=${collapsed && collapsed.mode}`)
  checker.check('the sphere collapses while indexing', collapsed !== null && collapsed.pulse <= 0.62, `scale ${collapsed && collapsed.pulse}`)
  checker.check('the collapse reports chaos', collapsed !== null && collapsed.chaos >= 0.9, `chaos ${collapsed && collapsed.chaos}`)
  console.log(`sphere-motion: indexing mode=${collapsed && collapsed.mode} scale=${collapsed && collapsed.pulse} chaos=${collapsed && collapsed.chaos}`)
} catch (error) {
  checker.check('the CDP probe completed', false, String(error && error.message ? error.message : error).slice(0, 300))
} finally {
  if (socket !== null) socket.close()
  child.kill()
  await sleep(300)
  try {
    const { rmSync } = await import('node:fs')
    rmSync(profile, { recursive: true, force: true })
  } catch {
    // best effort
  }
}

console.log(`sphere-motion: ${checker.passed} checks passed`)
if (checker.failures.length > 0) {
  for (const failure of checker.failures) console.error(`  FAIL ${failure.label}${failure.detail ? ` — ${failure.detail}` : ''}`)
  process.exit(1)
}
