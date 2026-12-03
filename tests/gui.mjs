// The panel half, rendered in jsdom against a fake host.
//
// Every assertion here is something a person would notice: the board renders,
// the sphere canvas exists, the cards carry the project's numbers, search
// answers, and unregistering the plugin removes the panel and its styles.

import { readFile } from 'node:fs/promises'
import { JSDOM } from 'jsdom'
import React from 'react'
import { createRoot } from 'react-dom/client'
import { createChecker } from './harness.mjs'

const checker = createChecker()
const { check, equal } = checker

const PROJECT = {
  id: 'demo',
  name: 'demo',
  root: 'D:/work/demo',
  createdAt: Date.now() - 86400000,
  updatedAt: Date.now() - 60000,
  status: 'idle',
  lastIndexedAt: Date.now() - 60000,
  durationMs: 4200,
  files: 2,
  nodes: 4,
  edges: 3,
  languages: { javascript: 2 },
  error: '',
  settings: {},
  skipped: [],
  extractorErrors: [],
  warnings: [],
  truncated: false,
}

const NODES = [
  { id: 'demo:demo', label: 'Project', name: 'demo', file: '' },
  { id: 'demo:src/a.js', label: 'File', name: 'src/a.js', file: 'src/a.js' },
  { id: 'demo:castAll', label: 'Function', name: 'castAll', file: 'src/a.js', line: 3 },
  { id: 'demo:helper', label: 'Function', name: 'helper', file: 'src/a.js', line: 9 },
]

const EDGES = [
  { from: 'demo:demo', to: 'demo:src/a.js', type: 'CONTAINS' },
  { from: 'demo:src/a.js', to: 'demo:castAll', type: 'DEFINES' },
  { from: 'demo:castAll', to: 'demo:helper', type: 'CALLS' },
]

const STATS = {
  nodes: 4,
  edges: 3,
  symbols: 3,
  files: 1,
  byLabel: { Function: 2, File: 1 },
  byType: { CONTAINS: 1, DEFINES: 1, CALLS: 1 },
  topFiles: [{ file: 'src/a.js', count: 3 }],
  updatedAt: '2026-01-01T00:00:00.000Z',
}

// One warning and one skipped path, so the health panel has real rows to explain.
PROJECT.warnings = ['stopped at the file cap after 1,200 files; raise maxFiles to index the rest']
PROJECT.skipped = [{ file: 'assets/logo.png', reason: 'binary' }]

const ROUTES = [
  ['/status', () => ({ home: 'C:/tmp/loom', version: '9.9.9', recovery: null, settings: {}, projects: [PROJECT] })],
  ['/projects/inspect', () => ({ root: 'D:/work/demo', indexable: true, files: 12, bytes: 2048, languages: [{ language: 'javascript', files: 12 }], warnings: [], code: null, reason: '' })],
  ['/projects/demo/graph', () => ({ nodes: NODES, edges: EDGES, truncated: false, stats: STATS, scope: 'graph' })],
  ['/projects/demo/architecture', () => ({ project: PROJECT, architecture: { packages: [{ name: 'demo', dir: 'src', files: 2 }], routes: [], clusters: [], entryPoints: ['src/a.js'], hotspots: [] } })],
  ['/projects/demo/adr', () => ({ adr: { sections: { decision: 'keep it dark' }, note: '', updatedAt: null } })],
  ['/projects/demo/search', () => ({ results: [{ id: 'demo:castAll', label: 'Function', name: 'castAll', file: 'src/a.js', line: 3, score: 1 }] })],
  ['/projects/demo/snippet', () => ({ node: NODES[2], code: 'export function castAll() {\n  helper()\n}' })],
  ['/projects/demo', () => ({ project: PROJECT, run: null, stats: STATS, schema: { nodeLabels: ['File', 'Function'], edgeTypes: ['CALLS'] } })],
  ['/projects/demo/trace', () => ({ paths: [{ nodes: [{ id: 'demo:castAll', name: 'castAll' }, { id: 'demo:helper', name: 'helper' }] }], error: '' })],
  ['/projects/demo/outline', () => ({ file: 'src/a.js', count: 1, total: 1, truncated: false, symbols: [{ id: 'demo:castAll', label: 'Function', name: 'castAll', line: 3, signature: 'function castAll(values)' }] })],
  ['/projects/demo/cypher', () => ({ columns: ['label', 'nodes'], rows: [{ label: 'Function', nodes: 2 }], rowCount: 1, matched: 1, truncated: false })],
  ['/settings', () => ({ settings: { maxFiles: 4000, maxFileSizeKb: 512, maxNodes: 120000 }, defaults: {} })],
]

const calls = []
function fakeFetch(url) {
  const text = String(url)
  calls.push(text)
  const path = text.replace(/^\/dsh-loom/, '')
  const route = ROUTES.find(([prefix]) => path === prefix || path.startsWith(`${prefix}?`))
  if (route === undefined) {
    return Promise.resolve({ ok: false, status: 404, text: async () => JSON.stringify({ error: `no route ${path}` }) })
  }
  const payload = route[1]()
  return Promise.resolve({ ok: true, status: 200, text: async () => JSON.stringify(payload) })
}

const dom = new JSDOM('<!doctype html><html><head></head><body><div id="root"></div></body></html>', {
  url: 'http://127.0.0.1:7788/',
  pretendToBeVisual: true,
})
const { window } = dom
globalThis.window = window
globalThis.document = window.document
if (globalThis.navigator === undefined) globalThis.navigator = window.navigator
globalThis.fetch = fakeFetch
globalThis.requestAnimationFrame = (callback) => window.setTimeout(() => callback(Date.now()), 16)
globalThis.cancelAnimationFrame = (handle) => window.clearTimeout(handle)
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} })
window.matchMedia = globalThis.matchMedia
// jsdom has no canvas backend; the hero is expected to fall back to its text state.
window.HTMLCanvasElement.prototype.getContext = function getContext() {
  return null
}
window.fetch = fakeFetch
window.ResizeObserver = globalThis.ResizeObserver

const requireShim = (name) => {
  if (name === 'react') return React
  throw new Error(`unexpected require(${name})`)
}

const clientText = await readFile(new URL('../lib/client.js', import.meta.url), 'utf8')
let module_ = null
window.__ModuleLoader__ = {
  load(definition) {
    module_ = definition.factory(requireShim)
  },
}
new Function(clientText)()
check('the bundle registers itself', module_ !== null && typeof module_.apply === 'function')

const registered = []
const slotRegistrations = []
const slots = {
  inject(name, factory) {
    const value = factory()
    slotRegistrations.push({ name, value })
    return () => {}
  },
  register(spec, component) {
    registered.push({ spec, component })
    return () => {}
  },
}
const services = { slots }
const disposers = []
const ctx = {
  get(name) {
    return services[name]
  },
  effect(fn) {
    const dispose = fn()
    disposers.push(dispose)
    return dispose
  },
  on() {
    return () => {}
  },
}
module_.apply(ctx)

check('main slot registered', registered.some((entry) => entry.spec.name === 'main'))
check('sidebar entry registered', registered.some((entry) => entry.spec.name === 'sidebar.panellist' && entry.spec.label() === 'Loom'))
check('one stylesheet injected', document.querySelectorAll('style[data-plugin="dsh-loom"]').length === 1)
check('stylesheet carries the board', (document.querySelector('style[data-plugin="dsh-loom"]').textContent || '').includes('.loom-main'))

const main = registered.find((entry) => entry.spec.name === 'main').component
const container = document.getElementById('root')
const root = createRoot(container)
root.render(React.createElement(main))

const flush = async (rounds = 8) => {
  for (let index = 0; index < rounds; index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}
const text = () => container.textContent || ''
const click = (element) => element.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }))
const type = (element, value) => {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
  setter.call(element, value)
  element.dispatchEvent(new window.Event('input', { bubbles: true }))
}

await flush(14)
check('the board renders', container.querySelector('.loom') !== null)
check('wordmark present', text().includes('LOOM'))
check('kpis read the project', text().includes('nodes') && text().includes('edges'))
check('projects rail lists the project', container.querySelectorAll('.loom-project').length === 1)
check('the sphere canvas exists', container.querySelector('.loom-hero canvas') !== null)
const renderer = container.querySelector('.loom-hero canvas').getAttribute('data-renderer')
check('the sphere reports its renderer', renderer === 'text' || renderer === 'canvas2d' || renderer === 'webgl2', `renderer=${renderer}`)
check('hero aria label names the sphere', /Graph sphere: 4 nodes/.test(container.querySelector('.loom-hero canvas').getAttribute('aria-label') || ''))
check('six instrument cards', container.querySelectorAll('.loom-cards .loom-panel').length === 6, `cards=${container.querySelectorAll('.loom-cards .loom-panel').length}`)

  // Health used to be a bare number next to the title. Each signal now says what
  // it is, and hovering any card count explains what the number counts.
  const healthRows = [...container.querySelectorAll('.loom-health-row')]
  check('health explains each signal in words', healthRows.length === 2 && text().includes('Index warnings') && text().includes('Paths skipped'), `rows=${healthRows.length}`)
  check('health rows carry a hover explanation', healthRows.length > 0 && healthRows.every((row) => (row.getAttribute('title') || '').length > 40))
  check('every card count explains what it counts', [...container.querySelectorAll('.loom-count')].every((span) => (span.getAttribute('title') || '').length > 8), [...container.querySelectorAll('.loom-count')].map((span) => span.getAttribute('title') || '(none)').join(' | '))

  const hubChip = container.querySelector('.loom-chip')
  if (hubChip) {
    hubChip.click()
    await flush(6)
    check('selecting a hub names it in the hero', (container.textContent || '').includes('selected ·'))
  }
;['Memory', 'Graph', 'Label mix', 'Edge types', 'Terminal'].forEach((name) => check(`card: ${name}`, text().includes(name)))
check('label mix shows Function', container.querySelectorAll('.loom-rose-row').length >= 2)
check('edge types show CALLS', text().includes('CALLS'))
check('no unrouted fetch', calls.every((url) => ROUTES.some(([prefix]) => url.replace(/^\/dsh-loom/, '').startsWith(prefix))), calls.filter((url) => !ROUTES.some(([prefix]) => url.replace(/^\/dsh-loom/, '').startsWith(prefix))).join(', '))

const searchInput = container.querySelector('input[placeholder="Search symbols and files…"]')
check('terminal input present', searchInput !== null)
if (searchInput !== null) {
  searchInput.value = 'cast'
  const runButton = [...container.querySelectorAll('button')].find((button) => (button.textContent || '') === 'Run')
  check('terminal has a run button', runButton !== undefined)
  if (runButton !== undefined) runButton.click()
  await flush(8)
  const rows = [...container.querySelectorAll('.loom-line[role="button"]')]
  const hit = rows.find((row) => (row.textContent || '').includes('castAll'))
  check('search answers with a row', hit !== undefined)
  if (hit !== undefined) {
    click(hit)
    await flush(8)
    check('clicking a row reads the snippet', text().includes('export function castAll'))
    check('the sphere inspector opens', container.querySelector('.loom-peek') !== null)
  }
}

const shellText = text()
check('footer names the store', shellText.includes('C:/tmp/loom'))
check('version in footer', shellText.includes('v9.9.9'))

// The dossier carries the working tools the board no longer shows as tabs.
const dossierButton = [...container.querySelectorAll('button')].find((button) => (button.textContent || '').includes('Dossier'))
check('dossier button present', dossierButton !== undefined)
if (dossierButton !== undefined) {
  dossierButton.click()
  await flush(6)
  check('dossier opens', container.querySelector('.loom-drawer') !== null)
  const tabs = [...container.querySelectorAll('.loom-tab[role="tab"]')].map((tab) => (tab.textContent || '').trim())
  check('dossier tabs', ['Trace', 'Outline', 'Schema', 'ADR', 'Settings'].every((name) => tabs.includes(name)), tabs.join('|'))

  const fromInput = container.querySelector('input[placeholder="From symbol"]')
  check('trace panel asks for a from symbol', fromInput !== null)
  if (fromInput !== null) {
    type(fromInput, 'castAll')
    const traceButton = [...container.querySelectorAll('.loom-drawer button:not([role="tab"])')].find((button) => (button.textContent || '') === 'Trace')
    if (traceButton !== undefined) traceButton.click()
    await flush(6)
    check('trace answers with a path', (container.querySelector('.loom-path') || {}).textContent?.includes('helper') === true)
  }

  const outlineTab = [...container.querySelectorAll('.loom-tab')].find((tab) => (tab.textContent || '').trim() === 'Outline')
  check('outline tab present', outlineTab !== undefined)
  if (outlineTab !== undefined) {
    outlineTab.click()
    await flush(4)
    const fileInput = container.querySelector('input[placeholder="src/host/20-graph.js"]')
    check('outline asks for a file', fileInput !== null)
    if (fileInput !== null) {
      type(fileInput, 'src/a.js')
      const outlineButton = [...container.querySelectorAll('.loom-drawer button:not([role="tab"])')].find((button) => (button.textContent || '') === 'Outline')
      if (outlineButton !== undefined) outlineButton.click()
      await flush(6)
      check('outline lists the symbol', text().includes('function castAll(values)'))
    }
  }

  const schemaTab = [...container.querySelectorAll('.loom-tab')].find((tab) => (tab.textContent || '').trim() === 'Schema')
  if (schemaTab !== undefined) {
    schemaTab.click()
    await flush(4)
    const runButton = [...container.querySelectorAll('.loom-drawer button')].find((button) => (button.textContent || '') === 'Run')
    check('schema has a run button', runButton !== undefined)
    if (runButton !== undefined) {
      runButton.click()
      await flush(6)
      check('schema renders the table', container.querySelector('.loom-table th')?.textContent === 'label')
    }
  }

  const settingsTab = [...container.querySelectorAll('.loom-tab')].find((tab) => (tab.textContent || '').trim() === 'Settings')
  if (settingsTab !== undefined) {
    settingsTab.click()
    await flush(6)
    check('settings panel reads the store', text().includes('Max files'))
  }

  const close = container.querySelector('.loom-drawer button[aria-label="Close dossier"]')
  if (close !== null) close.click()
  await flush(4)
  check('dossier closes', container.querySelector('.loom-drawer') === null)
}

// --- polish: shortcuts, persistence, copy, sphere filter ----------------------

const keydown = (key) => window.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true }))

keydown('?')
await flush(4)
check('? opens the shortcut sheet', container.querySelector('.loom-help') !== null)
keydown('Escape')
await flush(4)
check('Escape closes the shortcut sheet', container.querySelector('.loom-help') === null)

keydown('d')
await flush(6)
check('d opens the dossier', container.querySelector('.loom-drawer') !== null)
keydown('2')
await flush(6)
check('1-5 switches the dossier tab', ((container.querySelector('.loom-tab.is-active') || {}).textContent || '').includes('Outline'))
keydown('Escape')
await flush(4)
check('Escape closes the dossier', container.querySelector('.loom-drawer') === null)

// A shortcut must not fire while the user is typing a path.
const addInput = container.querySelector('#loom-add-root')
check('the add-project field is addressable', addInput !== null)
if (addInput !== null) {
  addInput.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'd', bubbles: true }))
  await flush(4)
  check('shortcuts ignore typing', container.querySelector('.loom-drawer') === null)
}

const prefsRaw = window.localStorage.getItem('loom.prefs.v1')
check('preferences are persisted', typeof prefsRaw === 'string' && prefsRaw.includes('dossierTab'), String(prefsRaw))

let clipboardText = null
document.execCommand = () => true
try {
  Object.defineProperty(window.navigator, 'clipboard', {
    configurable: true,
    value: { writeText: async (value) => { clipboardText = value } },
  })
} catch (error) {
  // Older jsdom: the selection fallback is exercised instead.
}
const copyButton = container.querySelector('.loom-copy')
check('a copy affordance renders', copyButton !== null)
if (copyButton !== null) {
  copyButton.click()
  await flush(8)
  check('copy confirms in place', (copyButton.textContent || '').trim() === 'copied', copyButton.textContent)
  if (clipboardText !== null) check('copy writes the value', clipboardText.length > 0, clipboardText)
}

const filesFilter = [...container.querySelectorAll('.loom-filter')].find((button) => (button.textContent || '') === 'Files')
check('the sphere exposes filters', filesFilter !== undefined)
if (filesFilter !== undefined) {
  filesFilter.click()
  await flush(10)
  const label = container.querySelector('.loom-hero canvas').getAttribute('aria-label') || ''
  check('a filter narrows the sphere', /Graph sphere: [0-3] nodes/.test(label), label)
  const allFilter = [...container.querySelectorAll('.loom-filter')].find((button) => (button.textContent || '') === 'All')
  check('an All filter exists', allFilter !== undefined)
  if (allFilter !== undefined) allFilter.click()
  await flush(10)
  check('the filter can be cleared', /Graph sphere: 4 nodes/.test(container.querySelector('.loom-hero canvas').getAttribute('aria-label') || ''))
}

root.unmount()
for (const dispose of disposers) dispose()
check('unload removes the stylesheet', document.querySelectorAll('style[data-plugin="dsh-loom"]').length === 0)

// Canvas2D fallback: a browser without WebGL2 must still get the sphere.
const canvasCalls = { arcs: 0, texts: 0 }
window.HTMLCanvasElement.prototype.getContext = function getContext(type) {
  if (type !== '2d') return null
  return {
    setTransform() {},
    clearRect() {},
    fillRect() {},
    beginPath() {},
    arc(x, y, radius) {
      if (Number.isFinite(x) && Number.isFinite(y) && radius > 0) canvasCalls.arcs += 1
    },
    fill() {},
    moveTo() {},
    lineTo() {},
    stroke() {},
    fillText() {
      canvasCalls.texts += 1
    },
    createRadialGradient() {
      return { addColorStop() {} }
    },
  }
}
const fallbackRoot = createRoot(container)
fallbackRoot.render(React.createElement(main))
await flush(12)
const fallbackCanvas = container.querySelector('.loom-hero canvas')
check('no webgl2 still draws', fallbackCanvas !== null && fallbackCanvas.getAttribute('data-renderer') === 'canvas2d', fallbackCanvas ? String(fallbackCanvas.getAttribute('data-renderer')) : 'no canvas')
check('canvas2d fallback plots points', canvasCalls.arcs >= 4, `arcs=${canvasCalls.arcs}`)
fallbackRoot.unmount()

// --- a store problem is said out loud, not shown as an empty board -----------
// A home that cannot be created answers every route with 200 and an empty
// project list; without a banner the panel looks like a fresh install while
// nothing can ever be saved.
{
  const healthy = ROUTES[0][1]
  ROUTES[0][1] = () => ({ home: 'C:/tmp/loom', version: '9.9.9', recovery: '', homeError: '', settings: {}, projects: [PROJECT] })
  const healthyRoot = createRoot(container)
  healthyRoot.render(React.createElement(main))
  await flush(12)
  check('a healthy store shows no warning', container.querySelector('.loom-rail .loom-warn') === null)
  healthyRoot.unmount()

  ROUTES[0][1] = () => ({
    home: 'C:/tmp/loom',
    version: '9.9.9',
    recovery: '',
    homeError: "ENOTDIR: not a directory, mkdir 'C:\\tmp\\loom'",
    settings: {},
    projects: [],
  })
  const brokenRoot = createRoot(container)
  brokenRoot.render(React.createElement(main))
  await flush(12)
  const warn = container.querySelector('.loom-rail .loom-warn')
  check('an unusable store warns in the rail', warn !== null)
  check('the warning says what to fix', (warn ? warn.textContent || '' : '').includes('DSH_HOME'))
  check('the warning names the underlying error', (warn ? warn.textContent || '' : '').includes('ENOTDIR'))
  brokenRoot.unmount()

  ROUTES[0][1] = () => ({ home: 'C:/tmp/loom', version: '9.9.9', recovery: '2 interrupted index run(s) were marked as failed', homeError: '', settings: {}, projects: [] })
  const recoveryRoot = createRoot(container)
  recoveryRoot.render(React.createElement(main))
  await flush(12)
  const recoveryNote = container.querySelector('.loom-rail .loom-warn')
  check('a recovery note is shown too', recoveryNote !== null && (recoveryNote.textContent || '').includes('interrupted index run'))
  recoveryRoot.unmount()
  ROUTES[0][1] = healthy
}

console.log(`gui: ${checker.passed} checks passed`)
if (checker.failures.length > 0) {
  for (const failure of checker.failures) console.error(`FAIL ${failure.label}${failure.detail ? ` — ${failure.detail}` : ''}`)
  process.exitCode = 1
}
