// Build a static preview of the Loom panel from a real index, for screenshots.
//
//   node scripts/preview.mjs D:\path\to\repo [outDir]
//
// It boots the real host half against a throwaway DSH_HOME, indexes the given
// repository, captures the exact payloads every panel tab requests, and writes
// docs/preview/{index.html,payload.js,react.js,preview-mount.js} next to a copy
// of lib/client.js. scripts/shots.mjs then renders each tab with headless
// Chromium. Nothing here touches the live harness store.

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, basename, resolve } from 'node:path'
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, existsSync } from 'node:fs'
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

// The panel always boots from GET /status before it can start an index; do the
// same here. (tests/harness.mjs fakes the request stream, and a POST as the very
// first call never gets its body ticks.)
await get('/dsh-loom/health')
const started = Date.now()
const accepted = await post('/dsh-loom/projects/index', { root: repo, name: basename(repo) }).catch((error) => {
  console.error('index request failed:', error)
  process.exit(1)
})
console.log('accepted', accepted.status, JSON.stringify(accepted.project?.id ?? accepted))
const projectId = accepted.project.id
const done = await waitFor(async () => {
  const state = await get(`/dsh-loom/projects/${projectId}`)
  return state.run !== null && state.run.phase === 'done' ? state : undefined
}, { timeoutMs: 15 * 60 * 1000, intervalMs: 250 })
console.log(`indexed ${repo} -> ${done.project.files} files, ${done.project.nodes} nodes, ${done.project.edges} edges in ${Date.now() - started} ms`)

const PAYLOAD = {}
PAYLOAD['/dsh-loom/status'] = await get('/dsh-loom/status')
PAYLOAD['/dsh-loom/projects/inspect'] = await get(
  `/dsh-loom/projects/inspect?root=${encodeURIComponent(repo)}`,
)
PAYLOAD[`/dsh-loom/projects/${projectId}`] = await get(`/dsh-loom/projects/${projectId}`)
PAYLOAD[`/dsh-loom/projects/${projectId}/graph`] = await get(`/dsh-loom/projects/${projectId}/graph?limit=700`)
PAYLOAD[`/dsh-loom/projects/${projectId}/architecture`] = await get(`/dsh-loom/projects/${projectId}/architecture`)
PAYLOAD[`/dsh-loom/projects/${projectId}/coverage`] = await get(`/dsh-loom/projects/${projectId}/coverage`)
PAYLOAD[`/dsh-loom/projects/${projectId}/adr`] = await get(`/dsh-loom/projects/${projectId}/adr`)

const architecture = PAYLOAD[`/dsh-loom/projects/${projectId}/architecture`].architecture
// A hotspot with a name like `set` makes a dull screenshot; prefer a symbol whose
// name actually says what it does, falling back to the hottest one.
const GENERIC_NAMES = new Set(['set', 'get', 'run', 'main', 'init', 'start', 'stop', 'call', 'apply', 'render', 'update', 'create', 'load', 'save', 'parse', 'build', 'handle', 'read', 'write', 'test', 'make', 'node'])
const descriptive = (architecture.hotspots ?? []).filter(
  (entry) => (entry.name ?? '').length >= 6 && !GENERIC_NAMES.has(entry.name),
)
const hotspot = descriptive[0] ?? (architecture.hotspots ?? [])[0]
const searchTerm = hotspot?.name ?? 'main'
PAYLOAD[`/dsh-loom/projects/${projectId}/search`] = await get(
  `/dsh-loom/projects/${projectId}/search?q=${encodeURIComponent(searchTerm)}&limit=40`,
)
const results = PAYLOAD[`/dsh-loom/projects/${projectId}/search`].results ?? []
const reference = results[0]?.qname ?? hotspot?.qname ?? ''
PAYLOAD[`/dsh-loom/projects/${projectId}/snippet`] = await get(
  `/dsh-loom/projects/${projectId}/snippet?reference=${encodeURIComponent(reference)}&context=6`,
)
const isSourceFile = (file) => /\.(mjs|cjs|js|jsx|ts|tsx|py|go|rs|c|h|cc|cpp|java|cs|rb|php|swift|kt)$/i.test(file ?? '')
// The outline reads best for the file the search hit came from; fall back to the
// busiest source file in the graph slice.
const snippetFile = PAYLOAD[`/dsh-loom/projects/${projectId}/snippet`].file ?? ''
const outlineFile = isSourceFile(results[0]?.file)
  ? results[0].file
  : pickOutlineFile(snippetFile === '' ? '' : snippetFile, PAYLOAD[`/dsh-loom/projects/${projectId}/graph`])
PAYLOAD[`/dsh-loom/projects/${projectId}/outline`] = await get(
  `/dsh-loom/projects/${projectId}/outline?file=${encodeURIComponent(outlineFile)}`,
)
PAYLOAD[`/dsh-loom/projects/${projectId}/cypher`] = await post(`/dsh-loom/projects/${projectId}/cypher`, {
  cypher: 'MATCH (f:Function)-[:CALLS]->(g) RETURN f.name, f.file, g.name LIMIT 12',
  limit: 12,
})

// Trace: pick a call that reads well. The 700-node visual slice is not the whole
// project, so ask the query engine for real CALLS edges instead of scanning it.
const callPairs = await queryRows('MATCH (f:Function)-[:CALLS]->(g:Function) RETURN f.qname, g.qname, f.file, g.file LIMIT 400')
const pair = pickTracePair(callPairs)
if (process.env.LOOM_PREVIEW_DEBUG === '1') console.log(`  call pairs: ${callPairs.length}, picked: ${JSON.stringify(pair)}`)
const traceFrom = pair?.from ?? hotspot?.qname ?? ''
const traceTo = pair?.to ?? ''
PAYLOAD[`/dsh-loom/projects/${projectId}/trace`] = await get(
  `/dsh-loom/projects/${projectId}/trace?from=${encodeURIComponent(traceFrom ?? '')}` +
    `${traceTo === '' ? '' : `&to=${encodeURIComponent(traceTo)}`}&direction=both&depth=8`,
)

const BOOT_SCRIPT = `// The client bundle self-registers here; preview-mount.js runs its factory.
window.__LOOM_BOOT__ = { id: null, factory: null }
window.__ModuleLoader__ = {
  load(spec) {
    window.__LOOM_BOOT__.id = spec.id
    window.__LOOM_BOOT__.factory = spec.factory
  },
}
`

const mountScript = `// Render the real panel against the captured payloads, then open one tab.
(function () {
  const route = window.__LOOM_CONFIG__
  const routes = window.__LOOM_PAYLOAD__.routes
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
  const ctx = {
    get(name) { return name === 'slots' ? slots : undefined },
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
  const fill = (selector, value) => {
    const input = document.querySelector(selector)
    if (input === null) return false
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    setter.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  }
  const clickTab = (label) => {
    const tab = Array.from(document.querySelectorAll('button[role="tab"]')).find((button) => (button.textContent || '').includes(label))
    if (tab === undefined) return false
    tab.click()
    return true
  }
  const clickButton = (label) => {
    const button = Array.from(document.querySelectorAll('button.dsh-loom-btn')).find((element) => (element.textContent || '').includes(label))
    if (button === undefined) return false
    button.click()
    return true
  }

  const clickGraphTool = (label) => {
    const button = Array.from(document.querySelectorAll('button.dsh-loom-graph-tool')).find((element) => (element.textContent || '') === label)
    if (button === undefined) return false
    button.click()
    return true
  }
  const PREP = {
    async Search() { fill('input[placeholder^="Search symbols"]', route.searchTerm); clickButton('Search') },
    async Outline() { fill('input[placeholder^="src/client"]', route.outlineFile); clickButton('Outline') },
    async Trace() {
      fill('input[placeholder^="From"]', route.traceFrom)
      if (route.traceTo !== '') fill('input[placeholder="To"]', route.traceTo)
      clickButton('Trace')
    },
    async Graph() {
      await wait(700)
      // ?view=3d renders the same slice through the oblique camera.
      if (new URLSearchParams(location.search).get('view') === '3d') {
        clickGraphTool('3D')
        await wait(900)
      }
    },
  }

  ;(async () => {
    await wait(700)
    const tab = new URLSearchParams(location.search).get('tab')
    if (tab !== null && tab !== 'Overview' && tab !== '') {
      clickTab(tab)
      await wait(400)
      if (PREP[tab] !== undefined) await PREP[tab]()
      await wait(900)
    } else {
      await wait(300)
      if (new URLSearchParams(location.search).get('form') === '1') {
        clickButton('Index repository')
        await wait(300)
        fill('input[placeholder^="D:"]', window.__LOOM_PAYLOAD__.root)
        await wait(900)
      }
      if (new URLSearchParams(location.search).get('switch') === '1') {
        const switcher = document.querySelector('.dsh-loom-switcher-button')
        if (switcher !== null) switcher.click()
        await wait(400)
      }
      if (new URLSearchParams(location.search).get('palette') === '1') {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }))
        await wait(500)
        const input = document.querySelector('.dsh-loom-palette-input')
        if (input !== null) {
          const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
          setter.call(input, 'arch')
          input.dispatchEvent(new Event('input', { bubbles: true }))
        }
        await wait(500)
      }
      await wait(200)
    }
    document.documentElement.setAttribute('data-shot-ready', '1')
  })()
})()
`

mkdirSync(outDir, { recursive: true })
writeFileSync(
  join(outDir, 'payload.js'),
  `window.__LOOM_PAYLOAD__ = ${JSON.stringify({ projectId, root: repo, searchTerm, outlineFile, traceFrom, traceTo, routes: PAYLOAD })}\n`,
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

writeFileSync(join(outDir, 'index.html'), page(JSON.stringify({ searchTerm, outlineFile, traceFrom, traceTo, projectId })), 'utf8')
writeFileSync(join(outDir, 'preview-boot.js'), BOOT_SCRIPT, 'utf8')
writeFileSync(join(outDir, 'preview-mount.js'), mountScript, 'utf8')

await rm(home, { recursive: true, force: true })
console.log(`preview written to ${outDir}`)
console.log(`  search=${searchTerm}  outline=${outlineFile}  trace=${traceFrom} -> ${traceTo}`)
console.log(`  cypher rows=${PAYLOAD[`/dsh-loom/projects/${projectId}/cypher`].rows?.length ?? 0}  nodes in graph slice=${(PAYLOAD[`/dsh-loom/projects/${projectId}/graph`].nodes ?? []).length}`)

/** Run a Cypher query and return its rows, or [] when the engine refuses it. */
async function queryRows(cypherText, limit = 400) {
  try {
    const payload = await post(`/dsh-loom/projects/${projectId}/cypher`, { cypher: cypherText, limit })
    return payload.rows ?? []
  } catch {
    return []
  }
}

/** A CALLS edge that reads well: two named symbols in different files. */
function pickTracePair(rows) {
  const BORING_FILE = /(^|\/)(lib|dist|build|out|archive|legacy|vendor|vendored|third_party|node_modules)(\/|$)/
  const isGeneric = (name) => (name ?? '').length < 5 || GENERIC_NAMES.has(name)
  const candidates = []
  for (const row of rows ?? []) {
    const fromQ = row['f.qname']
    const toQ = row['g.qname']
    const fromFile = row['f.file']
    const toFile = row['g.file']
    if (typeof fromQ !== 'string' || typeof toQ !== 'string') continue
    if (fromFile === toFile) continue
    const fromName = fromQ.slice(fromQ.lastIndexOf('.') + 1)
    const toName = toQ.slice(toQ.lastIndexOf('.') + 1)
    if (isGeneric(fromName) || isGeneric(toName)) continue
    // Prefer hand-written sources over bundles, vendored trees and archives.
    const boring = (BORING_FILE.test(fromFile ?? '') ? 1 : 0) + (BORING_FILE.test(toFile ?? '') ? 1 : 0)
    candidates.push({ from: fromQ, to: toQ, boring, score: fromQ.length + toQ.length })
  }
  candidates.sort((left, right) => left.boring - right.boring || left.score - right.score)
  return candidates[0]
}

/** The busiest source file in the slice is the most interesting outline. */
function pickOutlineFile(snippetFile, graph) {
  const isSource = (file) => /\.(mjs|cjs|js|jsx|ts|tsx|py|go|rs|c|h|cc|cpp|java|cs|rb|php|swift|kt)$/i.test(file)
  const counts = new Map()
  for (const node of graph.nodes ?? []) {
    if (node.file === undefined || node.file === '') continue
    counts.set(node.file, (counts.get(node.file) ?? 0) + 1)
  }
  if (snippetFile !== '' && isSource(snippetFile) && (counts.get(snippetFile) ?? 0) >= 4) return snippetFile
  const ranked = [...counts].sort((left, right) => right[1] - left[1]).filter(([file]) => isSource(file))
  return ranked[0]?.[0] ?? snippetFile
}

function page(configJson) {  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Loom</title>
<style>
  :root { color-scheme: dark;
    /* The Harness supplies these tokens; the preview page has to stand in for it. */
    --dsw-alias-bg-base: #0d1117;
    --dsw-alias-bg-layer-1: #161b22;
    --dsw-alias-bg-layer-2: #1c2128;
    --dsw-alias-bg-overlay: #21262d;
    --dsw-alias-border-l1: #30363d;
    --dsw-alias-border-l2: #3d444d;
    --dsw-alias-brand-primary: #2f81f7;
    --dsw-alias-label-primary: #e6edf3;
    --dsw-alias-label-secondary: #8b949e;
    --dsw-alias-state-error-primary: #f85149;
    --dsw-alias-state-idle-primary: #8b949e;
    --dsw-alias-state-success-primary: #3fb950;
    --dsw-alias-state-warn-primary: #d29922;
  }
  html, body { margin: 0; padding: 0; background: #0d1117; }
  body { font-family: "Segoe UI", system-ui, sans-serif; }
  #frame { width: 1400px; height: 880px; display: flex; flex-direction: column; }
  #bar { height: 40px; display: flex; align-items: center; gap: 8px; padding: 0 14px; background: #161b22; border-bottom: 1px solid #21262d; color: #8b949e; font-size: 12px; }
  #bar .dot { width: 10px; height: 10px; border-radius: 50%; background: #30363d; }
  #bar .name { color: #c9d1d9; font-weight: 600; }
  #root { flex: 1; min-height: 0; overflow: hidden; background: #0d1117; }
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

