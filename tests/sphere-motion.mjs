// Motion suite: the hero sphere is the product's centrepiece, so its rotation is
// measured in a real browser rather than argued from source.
//
// Chromium is driven over CDP: load the preview page, read the live camera from
// the canvas dataset twice with a real gap, then press the paused state and
// confirm it stops. Skips (exit 0, loud message) when no browser is present.

import { spawn } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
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

  const readCanvas = "(() => { const c = document.querySelector('.loom-hero canvas'); return c === null ? null : { yaw: Number(c.dataset.yaw), animating: c.dataset.animating, renderer: c.dataset.renderer } })()"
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
