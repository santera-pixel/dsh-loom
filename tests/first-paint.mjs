// The sphere must appear on first paint, without a resize.
//
// The bug: upload() ran once, at mount, and the render effect only re-ran when
// the canvas changed size. The panel mounts the hero before the graph exists
// (boot() is two round trips), so the point buffers were filled from an empty
// payload — and the draw loop then asked for 900 points from a 500-point
// buffer. Nothing drew until a resize re-ran the effect.
//
// This drives the real bundle in real Chromium, delays the /graph route so the
// empty-then-filled sequence is guaranteed, and compares what the GPU was
// actually given (bufferData byte sizes) with what it was asked to draw
// (drawArrays POINTS counts). A draw above the buffer's capacity is the bug
// stated as numbers, and it is the assertion, not a screenshot.

import { spawn } from 'node:child_process'
import { existsSync, readdirSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createChecker } from './harness.mjs'

const checker = createChecker()
const { check } = checker

const here = resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
const preview = join(here, 'docs', 'preview', 'index.html')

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
if (chrome === undefined) {
  console.log('first-paint: no chromium found; set LOOM_CHROME to run this suite')
  process.exit(0)
}
if (!existsSync(preview)) {
  console.log('first-paint: docs/preview/index.html is missing; run node scripts/preview.mjs . docs/preview')
  process.exit(0)
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
const port = 9361
const profile = join(here, '.tmp-firstpaint-profile')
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
  const target = await getJson(`/json/new?${encodeURIComponent('about:blank')}`, 'PUT')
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
    if (reply.result?.exceptionDetails) return { __error: reply.result.exceptionDetails.text }
    return reply.result?.result?.value
  }

  await send('Page.enable')
  await send('Runtime.enable')
  // Installed before any page script runs: record every buffer upload and every
  // POINTS draw, and hold the /graph answer back so the hero mounts against an
  // empty payload exactly as it does on a cold start.
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: `
      (() => {
        window.__gl = { uploads: [], draws: [] }
        const proto = window.WebGL2RenderingContext && window.WebGL2RenderingContext.prototype
        if (proto) {
          const realBufferData = proto.bufferData
          proto.bufferData = function (target, data, usage) {
            if (data && typeof data.byteLength === 'number') window.__gl.uploads.push({ bytes: data.byteLength })
            return realBufferData.call(this, target, data, usage)
          }
          const realDraw = proto.drawArrays
          proto.drawArrays = function (mode, first, count) {
            if (mode === 0) {
              window.__gl.draws.push({ points: count })
              if (window.__gl.draws.length > 4000) window.__gl.draws.splice(0, 2000)
            }
            return realDraw.call(this, mode, first, count)
          }
        }
        const wrap = (real) => async (url, options) => {
          const path = new URL(String(url), 'http://127.0.0.1/').pathname
          if (path.indexOf('/graph') >= 0) await new Promise((done) => setTimeout(done, 1500))
          return real(url, options)
        }
        let current = window.fetch
        Object.defineProperty(window, 'fetch', {
          configurable: true,
          get() { return current },
          set(value) { current = wrap(value) },
        })
      })()
    `,
  })
  await send('Page.navigate', { url: pathToFileURL(preview).href })

  const summary = `(() => {
    const g = window.__gl || { uploads: [], draws: [] }
    const sizes = [...new Set(g.uploads.map((entry) => entry.bytes))].sort((a, b) => a - b)
    const points = g.draws.map((entry) => entry.points)
    const canvas = document.querySelector('.loom-hero canvas')
    return {
      uploads: g.uploads.length,
      maxUploadBytes: sizes.length === 0 ? -1 : sizes[sizes.length - 1],
      capacityPoints: sizes.length === 0 ? -1 : Math.floor(sizes[sizes.length - 1] / 12),
      draws: g.draws.length,
      maxPoints: points.length === 0 ? -1 : Math.max(...points),
      lastPoints: points.length === 0 ? -1 : points[points.length - 1],
      renderer: canvas === null ? null : canvas.dataset.renderer,
    }
  })()`

  // The graph answer is held for 1.5 s, so this sample is the state a reader
  // sees before the data lands: the hero is mounted and drawing.
  await sleep(1200)
  const early = await evaluate(summary)
  check('the hero mounts before the graph arrives', early !== null && early.renderer !== null, `renderer=${early && early.renderer}`)
  check('the hero is drawing before the graph arrives', early !== null && early.draws > 0, `draws=${early && early.draws}`)

  // After the graph lands, the buffers must have been refilled. This is the
  // regression: on the old build the upload count never grew and the capacity
  // stayed at the empty payload's size while the loop asked for more.
  await sleep(2600)
  const late = await evaluate(summary)
  check('the buffers are refilled when the graph arrives', late !== null && late.uploads > early.uploads, `${early && early.uploads} -> ${late && late.uploads} uploads`)
  check('the point buffer holds every point that is drawn', late !== null && late.capacityPoints >= late.maxPoints, `capacity ${late && late.capacityPoints} points, drew ${late && late.maxPoints}`)
  check('the sphere is drawing the whole graph', late !== null && late.maxPoints > 500, `max ${late && late.maxPoints} points`)

  // And a resize must not be what makes it work: the numbers above were taken
  // with no resize at all. Resizing afterwards must not change the capacity.
  await send('Emulation.setDeviceMetricsOverride', { width: 1401, height: 881, deviceScaleFactor: 1, mobile: false })
  await sleep(900)
  const resized = await evaluate(summary)
  check('a resize does not change what is drawn', resized !== null && resized.maxPoints === late.maxPoints, `${late && late.maxPoints} -> ${resized && resized.maxPoints}`)
  check('the capacity still covers the draw after a resize', resized !== null && resized.capacityPoints >= resized.maxPoints, `capacity ${resized && resized.capacityPoints}, drew ${resized && resized.maxPoints}`)

  console.log(`first-paint: ${early && early.uploads} uploads before the graph, ${late && late.uploads} after; capacity ${late && late.capacityPoints} points for ${late && late.maxPoints} drawn`)
} catch (error) {
  check('the CDP probe completed', false, String(error && error.message ? error.message : error).slice(0, 300))
} finally {
  if (socket !== null) socket.close()
  child.kill()
  await sleep(400)
  try {
    rmSync(profile, { recursive: true, force: true })
  } catch {
    // best effort: Chromium may still hold the profile directory
  }
}

console.log(`first-paint: ${checker.passed} checks passed`)
if (checker.failures.length > 0) {
  for (const failure of checker.failures) console.error(`  FAIL ${failure.label}${failure.detail ? ` — ${failure.detail}` : ''}`)
  process.exit(1)
}
