// Build a static preview of the Loom panel from a real index, for screenshots.
//
//   node scripts/preview.mjs D:\path\to\repo [outDir]
//
// It boots the real host half against a throwaway DSH_HOME, indexes the given
// repository, captures the exact payloads the board requests, and writes
// docs/preview/{index.html,payload.js,react.js,preview-mount.js} next to a copy
// of lib/client.js. scripts/shots.mjs then renders the board with headless
// Chromium. Nothing here touches the live harness store.

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, basename, resolve } from 'node:path'
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs'
import { createFakeCtx, callRoute, waitFor } from '../tests/harness.mjs'

const repo = resolve(process.argv[2] ?? '.')
const outDir = resolve(process.argv[3] ?? 'docs/preview')
const home = await mkdtemp(join(tmpdir(), 'loom-preview-home-'))
process.env.DSH_HOME = home
process.env.DSH_LOOM_VERSION = 'preview'

const fake = createFakeCtx()
const host = await import('../lib/index.js')
host.apply(fake.ctx)
const route = fake.route()
if (route === undefined) throw new Error('the host half did not register its route')

const get = async (url) => (await callRoute(route.handler, { method: 'GET', url })).json
const post = async (url, body) => (await callRoute(route.handler, { method: 'POST', url, body })).json

// The board boots from GET /status before it can index; do the same here.
// (tests/harness.mjs fakes the request stream, and a POST as the very first
// call never gets its body ticks.)
await get('/dsh-loom/health')
const started = Date.now()
const accepted = await post('/dsh-loom/projects/index', { root: repo, name: basename(repo) }).catch((error) => {
  console.error('index request failed:', error)
  process.exit(1)
})
console.log('accepted', accepted.project?.id ?? JSON.stringify(accepted))
const projectId = accepted.project.id
const done = await waitFor(async () => {
  const state = await get(`/dsh-loom/projects/${projectId}`)
  return state.run !== null && state.run.phase === 'done' ? state : undefined
}, { timeoutMs: 15 * 60 * 1000, intervalMs: 250 })
console.log(`indexed ${repo} -> ${done.project.files} files, ${done.project.nodes} nodes, ${done.project.edges} edges in ${Date.now() - started} ms`)

const PAYLOAD = {}
PAYLOAD['/dsh-loom/status'] = await get('/dsh-loom/status')
// The picker's listing is captured from the real filesystem, so the shot shows
// the folders this machine actually has rather than a fixture.
PAYLOAD['/dsh-loom/fs/list'] = await get(`/dsh-loom/fs/list?path=${encodeURIComponent(repo)}`)
PAYLOAD['/dsh-loom/projects/inspect'] = await get(`/dsh-loom/projects/inspect?root=${encodeURIComponent(repo)}`)
PAYLOAD[`/dsh-loom/projects/${projectId}`] = await get(`/dsh-loom/projects/${projectId}`)
PAYLOAD[`/dsh-loom/projects/${projectId}/graph`] = await get(`/dsh-loom/projects/${projectId}/graph?limit=900`)
PAYLOAD[`/dsh-loom/projects/${projectId}/architecture`] = await get(`/dsh-loom/projects/${projectId}/architecture`)
PAYLOAD[`/dsh-loom/projects/${projectId}/adr`] = await get(`/dsh-loom/projects/${projectId}/adr`)

const architecture = PAYLOAD[`/dsh-loom/projects/${projectId}/architecture`].architecture
// A hotspot with a name like `set` makes a dull screenshot; prefer a symbol whose
// name actually says what it does, falling back to the hottest one.
const GENERIC_NAMES = new Set(['set', 'get', 'run', 'main', 'init', 'start', 'stop', 'call', 'apply', 'render', 'update', 'create', 'load', 'save', 'parse', 'build', 'handle', 'read', 'write', 'test', 'make', 'node'])
const ownSource = (architecture.hotspots ?? []).filter((entry) => String(entry.file ?? '').startsWith('src/'))
const descriptive = ownSource.filter((entry) => (entry.name ?? '').length >= 8 && !GENERIC_NAMES.has(entry.name))
const hotspot = descriptive[0] ?? ownSource[0] ?? (architecture.hotspots ?? [])[0]
const searchTerm = hotspot?.name ?? 'main'
PAYLOAD[`/dsh-loom/projects/${projectId}/search`] = await get(
  `/dsh-loom/projects/${projectId}/search?q=${encodeURIComponent(searchTerm)}&limit=40`,
)
const results = PAYLOAD[`/dsh-loom/projects/${projectId}/search`].results ?? []
const reference = results[0]?.qname ?? hotspot?.qname ?? ''
PAYLOAD[`/dsh-loom/projects/${projectId}/snippet`] = await get(
  `/dsh-loom/projects/${projectId}/snippet?reference=${encodeURIComponent(reference)}&context=6`,
)
// The outline is a separate route, and a shot that opens the drawer on Outline
// without it renders the empty state instead of the product working.
const outlineFile = String(
  PAYLOAD[`/dsh-loom/projects/${projectId}/snippet`].snippet?.file ??
  PAYLOAD[`/dsh-loom/projects/${projectId}/search`].results?.[0]?.file ??
  '',
)
if (outlineFile !== '') {
  PAYLOAD[`/dsh-loom/projects/${projectId}/outline`] = await get(
    `/dsh-loom/projects/${projectId}/outline?file=${encodeURIComponent(outlineFile)}`,
  )
}
// Trace wants a qualified name: a bare symbol name resolves only when unique,
// and in a real repo it usually is not.
const traceFrom = reference
PAYLOAD[`/dsh-loom/projects/${projectId}/trace`] = await get(
  `/dsh-loom/projects/${projectId}/trace?from=${encodeURIComponent(traceFrom)}&mode=calls&direction=in&depth=6`,
)

// The Traces panel posts real pairs and renders what the host recorded, so the
// capture has to be a real ingest: take the first traced path and record its
// hops, plus one endpoint the graph cannot resolve so the unresolved branch is
// in the screenshot rather than only in the test.
const tracedPath = (PAYLOAD[`/dsh-loom/projects/${projectId}/trace`].paths ?? [])[0]
const tracedNodes = tracedPath?.nodes ?? []
// Qualified names, not bare ones: a bare name resolves only when it is unique
// in the repository, and the point of the shot is a real recorded pair.
const tracePairs = []
for (let step = 1; step < tracedNodes.length; step += 1) {
  tracePairs.push({ from: tracedNodes[step - 1].qname, to: tracedNodes[step].qname, count: step })
}
if (tracePairs.length === 0) tracePairs.push({ from: traceFrom, to: traceFrom })
tracePairs.push({ from: traceFrom, to: 'notARealSymbolInThisRepo' })
PAYLOAD[`/dsh-loom/projects/${projectId}/traces`] = await post(`/dsh-loom/projects/${projectId}/traces`, {
  run: 'preview-run',
  pairs: tracePairs,
})
const tracePaste = tracePairs
  .map((pair) => `${pair.from} -> ${pair.to}${pair.count !== undefined ? ` x${pair.count}` : ''}`)
  .join('\n')

const BOOT_SCRIPT = `// The client bundle self-registers here; preview-mount.js runs its factory.
window.__LOOM_BOOT__ = { id: null, factory: null }
window.__ModuleLoader__ = {
  load(spec) {
    window.__LOOM_BOOT__.id = spec.id
    window.__LOOM_BOOT__.factory = spec.factory
  },
}
`

const mountScript = `// Render the real board against the captured payloads, then drive one state.
(function () {
  // A screenshot can ask for a different frame size: the panel's responsive
  // rules are only honest if the frame inside the window is that width too.
  const frameWidth = new URLSearchParams(location.search).get('frame')
  if (frameWidth !== null && /^[0-9]{3,4}$/.test(frameWidth)) {
    document.documentElement.style.setProperty('--frame-w', frameWidth + 'px')
  }
  // Screenshots cannot show the console; keep the first failure in the DOM so
  // --dump-dom can report it.
  const report = (where, error) => {
    const text = where + ': ' + String((error && error.stack) || error)
    console.error('LOOMERR', text)
    let pre = document.getElementById('shot-error')
    if (pre === null) {
      pre = document.createElement('pre')
      pre.id = 'shot-error'
      pre.style.cssText = 'position:fixed;left:8px;bottom:8px;max-width:90%;color:#f43f5e;font:11px monospace;z-index:99999;white-space:pre-wrap'
      document.body.appendChild(pre)
    }
    pre.textContent += text + '\\n'
  }
  window.addEventListener('error', (event) => report('window.error', event.error))
  window.addEventListener('unhandledrejection', (event) => report('unhandledrejection', event.reason))
  // The payload carries projectId/searchTerm/traceFrom; the older config object
  // only ever had two of them, which is how traceFrom came through undefined.
  const route = window.__LOOM_PAYLOAD__
  const routes = window.__LOOM_PAYLOAD__.routes
  // ?indexing=1 makes the captured project answer like a run in flight, so the
  // hero's collapse can be measured in a real browser without faking the DOM.
  if (new URLSearchParams(location.search).get('indexing') === '1') {
    const projectId = route.projectId
    const status = routes['/dsh-loom/status']
    const detail = routes['/dsh-loom/projects/' + projectId]
    if (status !== undefined && Array.isArray(status.projects)) {
      for (const project of status.projects) if (project.id === projectId) project.status = 'indexing'
    }
    if (detail !== undefined && detail.project !== undefined) detail.project.status = 'indexing'
    if (detail !== undefined) {
      detail.run = { id: 'run_preview', projectId, phase: 'extracting', filesSeen: 420, filesDone: 180, filesTotal: 900, symbols: 0, nodes: 0, edges: 0, startedAt: Date.now(), finishedAt: 0, error: '', cancelled: false }
    }
  }
  const answer = (value) => ({
    ok: true,
    status: 200,
    text: async () => JSON.stringify(value),
    json: async () => value,
  })
  window.fetch = async (url) => {
    const path = new URL(String(url), 'http://127.0.0.1/').pathname
    const value = routes[path]
    return answer(value === undefined ? {} : value)
  }
  if (typeof window.requestAnimationFrame !== 'function') {
    window.requestAnimationFrame = (fn) => setTimeout(() => fn(Date.now()), 16)
  }

  const React = window.__loomReact
  const boot = window.__LOOM_BOOT__
  const registrations = []
  const slots = {
    inject(name, callback) { callback() },
    register(spec, component) {
      registrations.push(Object.assign({}, spec, { component }))
      return () => {}
    },
  }
  // ?native=1 stands in for the host's folder chooser, so a shot can show what
  // Browse does when uiWorkspace is composed. The dialog itself is an OS window
  // and cannot appear in a page screenshot; what the shot proves is the path
  // landing in the field and reaching the inspect route.
  const native = new URLSearchParams(location.search).get('native') === '1'
  const ctx = {
    get(name) {
      if (name === 'slots') return slots
      if (name === 'uiWorkspace' && native) {
        return {
          async pickDirectory() {
            window.__loomNativePicks = (window.__loomNativePicks || 0) + 1
            return 'D:\\\\Pi-Project\\\\UEV'
          },
        }
      }
      return undefined
    },
    effect(factory) { const value = factory(); return () => { if (typeof value === 'function') value() } },
  }

  const module = boot.factory((name) => {
    if (name === 'react') return React
    throw new Error('unexpected require(' + name + ')')
  })
  module.apply(ctx)

  const main = registrations.find((entry) => entry.name === 'main')
  if (main === undefined) throw new Error('the panel did not register')
  window.__loomReactDOMClient.createRoot(document.getElementById('root')).render(React.createElement(main.component))

  const wait = (ms) => new Promise((done) => setTimeout(done, ms))
  const fill = (input, value) => {
    if (input === null || input === undefined) return false
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    setter.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  }
  const byText = (selector, text) => Array.from(document.querySelectorAll(selector)).find((element) => (element.textContent || '').trim() === text)
  const containing = (selector, text) => Array.from(document.querySelectorAll(selector)).find((element) => (element.textContent || '').includes(text))

  ;(async () => {
    await wait(900)
    const params = new URLSearchParams(location.search)
    const scene = params.get('scene')
    if (scene === 'inspect') {
      // Type a query in the terminal card, run it, then open the first hit.
      // The row has to come from the terminal's own result list: every panel on
      // the board renders \`.loom-line\`, so a document-wide query picks a side
      // column row and the shot ends up showing the wrong thing.
      const terminal = containing('.loom-panel', 'Terminal')
      fill(terminal === undefined ? null : terminal.querySelector('input.loom-input'), route.searchTerm)
      await wait(200)
      const run = terminal === undefined ? undefined : byText('button', 'Run') ?? containing('button', 'Run')
      if (run !== undefined) run.click()
      await wait(900)
      const rows = terminal === undefined ? [] : Array.from(terminal.querySelectorAll('.loom-line[role="button"]'))
      const first = rows.find((row) => (row.textContent || '').includes(route.searchTerm)) ?? rows[0]
      if (first !== undefined) first.click()
      await wait(900)
    }
    if (scene === 'form') {
      const add = containing('.loom-panel', 'Add project')
      const index = add === undefined ? undefined : containing('button', 'Index')
      if (index !== undefined) index.click()
      await wait(500)
    }
    if (scene === 'select') {
      // Select a hub so the shot shows the bold marker and the leader line.
      const chip = document.querySelector('.loom-chip')
      if (chip !== null) chip.click()
      await wait(800)
    }
    if (scene === 'dossier') {
      // Open the drawer and trace one real symbol through the graph.
      const open = byText('button', 'Dossier') ?? containing('button', 'Dossier')
      if (open !== undefined) open.click()
      await wait(500)
      if (route.traceFrom) fill(document.querySelector('input[placeholder="From symbol"]'), route.traceFrom)
      // The captured trace walks incoming CALLS edges, so the form has to ask
      // for the same direction or the fake fetch has no answer to return.
      const direction = document.querySelector('.loom-drawer select.loom-select')
      if (direction !== null) {
        const setSelect = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set
        setSelect.call(direction, 'in')
        direction.dispatchEvent(new Event('change', { bubbles: true }))
      }
      await wait(200)
      const trace = Array.from(document.querySelectorAll('.loom-drawer button:not([role="tab"])')).find((element) => (element.textContent || '').trim() === 'Trace')
      if (trace !== undefined) trace.click()
      await wait(900)
    }
    if (scene === 'browse') {
      // Click Browse with the fake host chooser composed (?native=1): the path
      // it returns has to land in the field and reach the inspect route.
      const add = containing('.loom-panel', 'Add project')
      const browse = add === undefined ? undefined : byText('button', 'Browse') ?? containing('button', 'Browse')
      if (browse !== undefined) browse.click()
      await wait(1200)
    }
    if (scene === 'picker') {
      // Open the folder picker on the real listing, so the shot shows the
      // breadcrumb, the folder rows and the confirm action rather than a form.
      const add = containing('.loom-panel', 'Add project')
      const browse = add === undefined ? undefined : byText('button', 'Browse') ?? containing('button', 'Browse')
      if (browse !== undefined) browse.click()
      await wait(900)
      const first = document.querySelector('.loom-picker-row')
      if (first !== null) first.focus()
      await wait(300)
    }
    if (scene === 'traces') {
      // Open the drawer on the Traces tab, paste the captured pairs and record
      // them, so the shot shows the host's own answer rather than a mock.
      const open = byText('button', 'Dossier') ?? containing('button', 'Dossier')
      if (open !== undefined) open.click()
      await wait(500)
      const tab = Array.from(document.querySelectorAll('.loom-drawer [role="tab"]')).find((element) => (element.textContent || '').trim() === 'Traces')
      if (tab !== undefined) tab.click()
      await wait(400)
      const pairs = document.querySelector('textarea[aria-label="Observed call pairs"]')
      if (pairs !== null && route.tracePaste) {
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
        setter.call(pairs, route.tracePaste)
        pairs.dispatchEvent(new Event('input', { bubbles: true }))
      }
      const run = document.querySelector('input[aria-label="Run label"]')
      if (run !== null) fill(run, 'preview-run')
      await wait(200)
      const record = Array.from(document.querySelectorAll('.loom-drawer button:not([role="tab"])')).find((element) => (element.textContent || '').trim() === 'Record')
      if (record !== undefined) record.click()
      await wait(900)
    }
    await wait(600)
    // ?metrics=1 reports the boxes the panel actually got, so a responsive
    // claim can be checked instead of eyeballed.
    if (new URLSearchParams(location.search).get('metrics') === '1') {
      const w = (selector) => {
        const element = document.querySelector(selector)
        return element ? Math.round(element.getBoundingClientRect().width) : -1
      }
      document.title = 'METRICS ' + JSON.stringify({
        vw: innerWidth,
        frame: w('#frame'),
        loom: w('.loom'),
        top: w('.loom-top'),
        main: w('.loom-main'),
        hero: w('.loom-hero'),
        cards: w('.loom-cards'),
        topKids: [...document.querySelectorAll('.loom-top > *')].map((element) => Math.round(element.getBoundingClientRect().width)),
        overflow: document.documentElement.scrollWidth > innerWidth,
      })
    }
    document.documentElement.setAttribute('data-shot-ready', '1')
  })()
})()
`

mkdirSync(outDir, { recursive: true })
writeFileSync(
  join(outDir, 'payload.js'),
  `window.__LOOM_PAYLOAD__ = ${JSON.stringify({ projectId, root: repo, searchTerm, traceFrom, tracePaste, routes: PAYLOAD })}\n`,
  'utf8',
)
copyFileSync('lib/client.js', join(outDir, 'client.js'))

// React ships CommonJS; give the page a five-line loader instead of a bundler.
const CJS = [
  ['react', 'node_modules/react/cjs/react.production.js'],
  ['scheduler', 'node_modules/scheduler/cjs/scheduler.production.js'],
  ['react-dom', 'node_modules/react-dom/cjs/react-dom.production.js'],
  ['react-dom/client', 'node_modules/react-dom/cjs/react-dom-client.production.js'],
]
const chunks = [
  '(function () {',
  '  var defs = {}, cache = {}',
  '  function define(id, fn) { defs[id] = fn }',
  '  function require(id) {',
  '    if (cache[id] !== undefined) return cache[id].exports',
  '    var module = (cache[id] = { exports: {} })',
  '    defs[id](module, module.exports, require)',
  '    return module.exports',
  '  }',
]
for (const [id, path] of CJS) {
  const source = readFileSync(path, 'utf8').replace(/<\/script/gi, '<\\/script')
  chunks.push(`  define(${JSON.stringify(id)}, function (module, exports, require) {`, source, '  })')
}
chunks.push(
  '  window.__loomReact = require("react")',
  '  window.__loomReactDOMClient = require("react-dom/client")',
  '  delete window.process',
  '})()',
)
writeFileSync(join(outDir, 'react.js'), chunks.join('\n'), 'utf8')

writeFileSync(join(outDir, 'index.html'), page(JSON.stringify({ searchTerm, projectId })), 'utf8')
writeFileSync(join(outDir, 'preview-boot.js'), BOOT_SCRIPT, 'utf8')
writeFileSync(join(outDir, 'preview-mount.js'), mountScript, 'utf8')

await rm(home, { recursive: true, force: true })
console.log(`preview written to ${outDir}`)
console.log(`  search=${searchTerm}  nodes in graph slice=${(PAYLOAD[`/dsh-loom/projects/${projectId}/graph`].nodes ?? []).length}`)

function page(configJson) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Loom</title>
<style>
  html, body { margin: 0; padding: 0; background: #07080c; }
  body { font-family: "Segoe UI", system-ui, sans-serif; }
  #frame { width: var(--frame-w, 1440px); height: var(--frame-h, 900px); display: flex; flex-direction: column; }
  #bar { height: 38px; display: flex; align-items: center; gap: 8px; padding: 0 14px; background: #0b0d12; border-bottom: 1px solid rgba(232,237,245,.09); color: #5b6575; font-size: 12px; }
  #bar .dot { width: 9px; height: 9px; border-radius: 50%; background: #ff2d95; box-shadow: 0 0 10px #ff2d95; }
  #bar .name { color: #e8edf5; font-weight: 600; }
  #root { flex: 1; min-height: 0; overflow: hidden; }
</style>
</head>
<body>
<div id="frame">
  <div id="bar"><span class="dot"></span><span class="name">DeepSeek Harness</span><span>/ Loom</span></div>
  <div id="root"></div>
</div>
<script>window.__LOOM_CONFIG__ = ${configJson}</script>
<script src="payload.js"></script>
<script src="react.js"></script>
<script src="preview-boot.js"></script>
<script src="client.js"></script>
<script src="preview-mount.js"></script>
</body>
</html>
`
}
