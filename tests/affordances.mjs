// The affordances half: every row that names a symbol, file or project has to
// land somewhere, every copy has to say it copied, every row has to show focus,
// and every panel has to say what it is waiting for or what went wrong.
//
// This drives the built bundle in jsdom against a fake host, the same way
// tests/gui.mjs does, so a regression here is a regression a person would hit.

import { readFile } from 'node:fs/promises'
import { JSDOM } from 'jsdom'
import React from 'react'
import { createRoot } from 'react-dom/client'
import { createChecker } from './harness.mjs'

const checker = createChecker()
const { check, equal } = checker

const DEEP_FILE = 'src/host/20-graph.js'

const PROJECT = {
  id: 'demo',
  name: 'demo',
  root: 'D:/work/demo',
  createdAt: Date.now() - 86400000,
  updatedAt: Date.now() - 60000,
  status: 'idle',
  lastIndexedAt: Date.now() - 60000,
  durationMs: 4200,
  files: 3,
  nodes: 6,
  edges: 5,
  languages: { javascript: 3 },
  error: '',
  settings: {},
  skipped: [{ file: DEEP_FILE, reason: 'binary' }],
  extractorErrors: [],
  warnings: ['stopped at the file cap after 1,200 files; raise maxFiles to index the rest'],
  truncated: false,
}

const NODES = [
  { id: 'demo:demo', label: 'Project', name: 'demo', file: '' },
  { id: 'demo:src/a.js', label: 'File', name: 'src/a.js', file: 'src/a.js' },
  { id: 'demo:castAll', label: 'Function', name: 'castAll', file: 'src/a.js', line: 3 },
  { id: 'demo:helper', label: 'Function', name: 'helper', file: 'src/a.js', line: 9 },
  { id: `demo:${DEEP_FILE}`, label: 'File', name: DEEP_FILE, file: DEEP_FILE },
  { id: 'demo:buildGraph', label: 'Function', name: 'buildGraph', file: DEEP_FILE, line: 40 },
]

const EDGES = [
  { from: 'demo:demo', to: 'demo:src/a.js', type: 'CONTAINS' },
  { from: 'demo:src/a.js', to: 'demo:castAll', type: 'DEFINES' },
  { from: 'demo:castAll', to: 'demo:helper', type: 'CALLS' },
  { from: 'demo:demo', to: `demo:${DEEP_FILE}`, type: 'CONTAINS' },
  { from: `demo:${DEEP_FILE}`, to: 'demo:buildGraph', type: 'DEFINES' },
]

const STATS = {
  nodes: 6,
  edges: 5,
  symbols: 4,
  files: 2,
  byLabel: { Function: 3, File: 2 },
  byType: { CONTAINS: 2, DEFINES: 2, CALLS: 1 },
  topFiles: [
    { file: DEEP_FILE, count: 12 },
    { file: 'src/a.js', count: 3 },
  ],
  updatedAt: '2026-01-01T00:00:00.000Z',
}

const ARCHITECTURE = {
  packages: [{ name: 'src', files: 2 }],
  routes: [{ name: 'GET /dsh-loom/status', file: 'src/host/85-routes.js', line: 12, props: {} }],
  hotspots: [
    { qname: 'demo:buildGraph', name: 'buildGraph', label: 'Function', file: DEEP_FILE, line: 40, callers: 5, calls: 2, score: 12, why: '5 caller(s) ×2 + 2 outgoing call(s)' },
  ],
  clusters: [],
  entryPoints: [{ qname: 'demo:castAll', name: 'castAll', label: 'Function', file: 'src/a.js', line: 3 }],
  counts: {},
}

// --- the fake host -----------------------------------------------------------
//
// `fail` and `slow` are mutable so a test can make one route answer with an
// error or late, which is how the error and loading states get exercised.

const fail = new Set()
const slow = new Map()
const calls = []

function query(path, key) {
  const index = path.indexOf('?')
  if (index === -1) return ''
  return new URLSearchParams(path.slice(index + 1)).get(key) || ''
}

function answer(path) {
  const bare = path.split('?')[0]
  if (bare === '/status') return { home: 'C:/tmp/loom', version: '9.9.9', recovery: null, settings: {}, projects: [PROJECT] }
  if (bare === '/projects/inspect') return { root: 'D:/work/demo', indexable: true, files: 12, bytes: 2048, languages: [], warnings: [], code: null, reason: '' }
  if (bare === '/projects/demo/graph') return { nodes: NODES, edges: EDGES, truncated: false, stats: STATS, scope: 'graph' }
  if (bare === '/projects/demo/architecture') return { project: PROJECT, architecture: ARCHITECTURE }
  if (bare === '/projects/demo/adr') return { adr: { sections: { decision: 'keep it dark' }, note: '', updatedAt: null } }
  if (bare === '/projects/demo/search') {
    const term = query(path, 'q')
    if (term === 'zzz') return { query: term, total: 0, results: [] }
    return { query: term, total: 1, results: [{ id: 'demo:castAll', label: 'Function', name: 'castAll', file: 'src/a.js', line: 3, score: 1 }] }
  }
  if (bare === '/projects/demo/snippet') {
    // The real route answers `{reference, snippet: {node, file, text}}`. The
    // fixture used to answer the flat shape, which is why the panel could read
    // the wrong level and still look green.
    return { reference: query(path, 'reference'), snippet: { node: NODES[2], file: 'src/a.js', startLine: 3, endLine: 5, text: 'export function castAll() {\n  helper()\n}', truncated: false } }
  }
  if (bare === '/projects/demo/outline') {
    const file = query(path, 'file')
    return { file, count: 1, total: 1, truncated: false, symbols: [{ id: 'demo:castAll', label: 'Function', name: 'castAll', line: 3, signature: 'function castAll(values)' }] }
  }
  if (bare === '/projects/demo/trace') return { paths: [{ nodes: [{ id: 'demo:castAll', name: 'castAll' }, { id: 'demo:helper', name: 'helper' }] }], error: '' }
  if (bare === '/projects/demo/cypher') return { columns: ['label', 'nodes'], rows: [{ label: 'Function', nodes: 2 }], rowCount: 1, matched: 1, truncated: false }
  if (bare === '/projects/demo') return { project: PROJECT, run: null, stats: STATS, schema: { nodeLabels: ['File', 'Function'], edgeTypes: ['CALLS'] } }
  if (bare === '/settings') return { settings: { maxFiles: 4000, maxFileSizeKb: 512, maxNodes: 120000 }, defaults: {} }
  return null
}

const PREFIXES = ['/status', '/projects/inspect', '/projects/demo/graph', '/projects/demo/architecture', '/projects/demo/adr', '/projects/demo/search', '/projects/demo/snippet', '/projects/demo/outline', '/projects/demo/trace', '/projects/demo/cypher', '/projects/demo', '/settings']

function fakeFetch(url) {
  const text = String(url)
  calls.push(text)
  const path = text.replace(/^\/dsh-loom/, '')
  const prefix = PREFIXES.find((entry) => path === entry || path.startsWith(`${entry}?`))
  if (prefix === undefined) {
    return Promise.resolve({ ok: false, status: 404, text: async () => JSON.stringify({ error: `no route ${path}` }) })
  }
  const respond = () => {
    if (fail.has(prefix)) {
      return { ok: false, status: 500, text: async () => JSON.stringify({ error: 'the store is locked by another process' }) }
    }
    return { ok: true, status: 200, text: async () => JSON.stringify(answer(path)) }
  }
  const wait = slow.get(prefix) || 0
  if (wait === 0) return Promise.resolve(respond())
  return new Promise((resolve) => setTimeout(() => resolve(respond()), wait))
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

const registered = []
const slots = {
  inject(name, factory) {
    factory()
    return () => {}
  },
  register(spec, component) {
    registered.push({ spec, component })
    return () => {}
  },
}
const disposers = []
const ctx = {
  get(name) {
    return name === 'slots' ? slots : undefined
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
const key = (element, name) => element.dispatchEvent(new window.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }))
const focusIn = (element) => element.dispatchEvent(new window.FocusEvent('focusin', { bubbles: true }))
const focusOut = (element) => element.dispatchEvent(new window.FocusEvent('focusout', { bubbles: true }))
const byText = (selector, wanted) => [...container.querySelectorAll(selector)].find((node) => (node.textContent || '').includes(wanted))
const outlineCalls = () => calls.filter((url) => url.includes('/outline?'))
/** The panel whose head names `title`, so a check cannot read another panel's state. */
const panelNamed = (title) => [...container.querySelectorAll('.loom-panel')].find((panel) => {
  const head = panel.querySelector('.loom-panel-head b')
  return head !== null && (head.textContent || '').trim() === title
})

await flush(14)

// --- 1. a row that names a file is a real control ---------------------------

const topRow = [...container.querySelectorAll('.loom-line[role="button"]')].find((row) => (row.getAttribute('title') || '').includes(DEEP_FILE))
check('a top-file row is a button', topRow !== undefined)
if (topRow !== undefined) {
  equal('the row is in the tab order', topRow.getAttribute('tabindex'), '0')
  check('the row has an accessible name', (topRow.getAttribute('aria-label') || '').length > 0, topRow.getAttribute('aria-label'))
  check('the row carries the full path in its title', (topRow.getAttribute('title') || '').includes(DEEP_FILE))
  check('the visible label is the short form', (topRow.textContent || '').includes('20-graph.js') && !(topRow.textContent || '').includes('src/host/20-graph.js'))
}

// --- 2. focus is visible on a row -------------------------------------------

if (topRow !== undefined) {
  focusIn(topRow)
  await flush(2)
  const ring = topRow.style.outline || ''
  check('a focused row shows a ring', ring.includes('solid') && ring.includes('var(--accent-hi)'), ring || '(none)')
  focusOut(topRow)
  await flush(2)
  check('the ring clears on blur', (topRow.style.outline || '') === '', topRow.style.outline)
}

// --- 3. clicking a file row lands on the outline for that file --------------

const before = outlineCalls().length
if (topRow !== undefined) {
  click(topRow)
  await flush(10)
  check('the dossier opens on a file click', container.querySelector('.loom-drawer') !== null)
  const activeTab = container.querySelector('.loom-tab.is-active')
  check('the outline tab is the one that opens', ((activeTab || {}).textContent || '').includes('Outline'), (activeTab || {}).textContent)
  const asked = outlineCalls().slice(before)
  check('the outline request names the full path', asked.some((url) => url.includes(encodeURIComponent(DEEP_FILE))), asked.join(' | '))
  check('the outline panel shows the file it read', text().includes(DEEP_FILE))
  check('the outline lists the symbol', text().includes('function castAll(values)'))
}

// --- 4. a symbol row in the outline opens the peek --------------------------

const symbolRow = [...container.querySelectorAll('.loom-drawer .loom-line[role="button"]')].find((row) => (row.textContent || '').includes('castAll'))
check('an outline symbol row is a button', symbolRow !== undefined)
if (symbolRow !== undefined) {
  click(symbolRow)
  await flush(8)
  check('clicking a symbol opens the peek', container.querySelector('.loom-peek') !== null)
  check('the peek reads the source', text().includes('export function castAll'))
  const peek = container.querySelector('.loom-peek')
  check('the peek names the file', (peek.textContent || '').includes('src/a.js'))
  const peekCopy = peek.querySelector('.loom-copy')
  check('the peek offers the path as a copy', peekCopy !== null)
  const peekOutline = [...peek.querySelectorAll('button')].find((button) => (button.textContent || '') === 'Outline')
  check('the peek offers the outline', peekOutline !== undefined)
  if (peekOutline !== undefined) {
    const seen = outlineCalls().length
    peekOutline.click()
    await flush(8)
    check('the peek outline lands on the file', outlineCalls().length > seen)
  }
  const close = peek.querySelector('button[aria-label="Close the source peek"]') || [...peek.querySelectorAll('button')].find((button) => (button.getAttribute('aria-label') || '').toLowerCase().includes('close'))
  if (close !== undefined && close !== null) close.click()
  await flush(4)
}

// --- 5. the health rows expand and their paths open -------------------------

const healthRows = [...container.querySelectorAll('.loom-health-row')]
check('health rows render', healthRows.length === 2, `rows=${healthRows.length}`)
const skippedRow = healthRows.find((row) => (row.textContent || '').includes('Paths skipped'))
check('the skipped row is a button', skippedRow !== undefined && skippedRow.getAttribute('role') === 'button')
if (skippedRow !== undefined) {
  equal('the row starts collapsed', skippedRow.getAttribute('aria-expanded'), 'false')
  click(skippedRow)
  await flush(4)
  equal('the row expands', skippedRow.getAttribute('aria-expanded'), 'true')
  const detail = container.querySelector('.loom-health-detail')
  check('the expanded row lists the paths', detail !== null && (detail.textContent || '').includes(DEEP_FILE))
  const pathLink = detail !== null ? detail.querySelector('button.loom-link') : null
  check('a skipped path is a link, not plain text', pathLink !== null)
  if (pathLink !== null) {
    const seen = outlineCalls().length
    click(pathLink)
    await flush(8)
    check('the path link opens the outline', outlineCalls().length > seen)
    check('the path link lands on the skipped file', outlineCalls().slice(seen).some((url) => url.includes(encodeURIComponent(DEEP_FILE))))
  }
  click(skippedRow)
  await flush(4)
  equal('the row collapses again', skippedRow.getAttribute('aria-expanded'), 'false')
}

// --- 6. architecture: a hotspot opens the peek, a route opens the file ------

const hotspotRow = [...container.querySelectorAll('.loom-line[role="button"]')].find((row) => (row.getAttribute('title') || '').includes('buildGraph'))
check('a hotspot row is a button', hotspotRow !== undefined)
if (hotspotRow !== undefined) {
  click(hotspotRow)
  await flush(8)
  check('the hotspot opens the peek', container.querySelector('.loom-peek') !== null)
  check('the peek names the hotspot', text().includes('buildGraph'))
}

const routeRow = [...container.querySelectorAll('.loom-line[role="button"]')].find((row) => (row.getAttribute('title') || '').includes('GET /dsh-loom/status'))
check('a route row is a button', routeRow !== undefined)
if (routeRow !== undefined) {
  const seen = outlineCalls().length
  click(routeRow)
  await flush(8)
  check('the route row opens its file', outlineCalls().slice(seen).some((url) => url.includes(encodeURIComponent('src/host/85-routes.js'))))
}

// --- 7. copy says it copied, then goes back ---------------------------------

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
const projectCopy = container.querySelector('.loom-project .loom-copy')
check('the project row offers a copy', projectCopy !== null)
if (projectCopy !== null) {
  const idle = (projectCopy.textContent || '').trim()
  click(projectCopy)
  await flush(8)
  check('copy confirms in place', (projectCopy.textContent || '').trim() === 'copied', projectCopy.textContent)
  if (clipboardText !== null) check('copy writes the root', clipboardText === PROJECT.root, clipboardText)
  await new Promise((resolve) => setTimeout(resolve, 1400))
  await flush(2)
  check('copy returns to its idle label', (projectCopy.textContent || '').trim() === idle, projectCopy.textContent)
}

// --- 8. the terminal: empty, error, and a snippet that can be copied --------

const searchInput = container.querySelector('input[placeholder="Search symbols and files…"]')
check('the terminal input is present', searchInput !== null)
if (searchInput !== null) {
  type(searchInput, 'zzz')
  const runButton = [...container.querySelectorAll('button')].find((button) => (button.textContent || '') === 'Run')
  if (runButton !== undefined) runButton.click()
  await flush(8)
  const empty = container.querySelector('.loom-empty')
  check('an empty search says what it searched for', empty !== null && (empty.textContent || '').includes('zzz'), empty ? empty.textContent : '(none)')
  check('the empty state offers a next action', empty !== null && [...empty.querySelectorAll('button')].length > 0)

  fail.add('/projects/demo/search')
  type(searchInput, 'cast')
  if (runButton !== undefined) runButton.click()
  await flush(8)
  const searchError = container.querySelector('.loom-field-error')
  check('a failed search names the cause', searchError !== null && (searchError.textContent || '').includes('the store is locked'), searchError ? searchError.textContent : '(none)')
  check('a failed search names the next action', searchError !== null && (searchError.textContent || '').includes('Check that the project is still indexed'))
  fail.delete('/projects/demo/search')

  type(searchInput, 'cast')
  if (runButton !== undefined) runButton.click()
  await flush(8)
  const hit = [...container.querySelectorAll('.loom-line[role="button"]')].find((row) => (row.textContent || '').includes('castAll'))
  check('search answers with a row', hit !== undefined)
  if (hit !== undefined) {
    click(hit)
    await flush(8)
    check('the snippet renders the host text field', text().includes('export function castAll'))
    const snippetCopy = [...container.querySelectorAll('.loom-copy')].find((button) => (button.getAttribute('title') || '') === 'Copy this source')
    check('the snippet offers a copy', snippetCopy !== undefined)
    if (snippetCopy !== undefined) {
      click(snippetCopy)
      await flush(8)
      check('the snippet copy confirms', (snippetCopy.textContent || '').trim() === 'copied', snippetCopy.textContent)
    }
    const snippetOutline = [...container.querySelectorAll('button')].find((button) => (button.textContent || '') === 'Outline')
    check('the snippet offers the outline', snippetOutline !== undefined)
  }
}

// --- 9. loading and error states name themselves ----------------------------

slow.set('/projects/demo/outline', 220)
const outlineTab = [...container.querySelectorAll('.loom-tab')].find((tab) => (tab.textContent || '').trim() === 'Outline')
if (outlineTab !== undefined) {
  outlineTab.click()
  await flush(4)
  // A fresh request is what puts the panel into its waiting state; re-selecting
  // the tab alone keeps the answer already on screen.
  const slowInput = container.querySelector('input[placeholder="src/host/20-graph.js"]')
  if (slowInput !== null) {
    type(slowInput, 'src/host/20-graph.js')
    const slowButton = [...container.querySelectorAll('.loom-drawer button:not([role="tab"])')].find((button) => (button.textContent || '') === 'Outline')
    if (slowButton !== undefined) slowButton.click()
    await flush(2)
    const status = container.querySelector('.loom-empty[role="status"]')
    check('a waiting panel says what it is waiting for', status !== null && (status.textContent || '').includes('Reading the file'), status ? status.textContent : '(none)')
    await flush(20)
  }
}
slow.delete('/projects/demo/outline')

fail.add('/projects/demo/outline')
if (outlineTab !== undefined) {
  outlineTab.click()
  await flush(4)
  const fileInput = container.querySelector('input[placeholder="src/host/20-graph.js"]')
  if (fileInput !== null) {
    type(fileInput, 'src/a.js')
    const outlineButton = [...container.querySelectorAll('.loom-drawer button:not([role="tab"])')].find((button) => (button.textContent || '') === 'Outline')
    if (outlineButton !== undefined) outlineButton.click()
    await flush(8)
    const note = container.querySelector('.loom-drawer .loom-error')
    check('a failed outline names the cause', note !== null && (note.textContent || '').includes('the store is locked'), note ? note.textContent : '(none)')
    check('a failed outline names the next action', note !== null && (note.textContent || '').includes('Re-index the project'))
  }
}
fail.delete('/projects/demo/outline')

// --- 10. nothing is pointer-only -------------------------------------------

const explicitButtons = [...container.querySelectorAll('[role="button"]')]
check('every explicit button is in the tab order', explicitButtons.length > 0 && explicitButtons.every((node) => node.getAttribute('tabindex') === '0'), explicitButtons.filter((node) => node.getAttribute('tabindex') !== '0').length + ' without tabindex')
check('every explicit button has a name', explicitButtons.every((node) => (node.getAttribute('aria-label') || node.textContent || '').trim().length > 0))

// --- 11. keyboard lands in the same place as the pointer --------------------

const rowFor = (file) => [...container.querySelectorAll('.loom-line[role="button"]')].find((row) => (row.getAttribute('title') || '').includes(file))
const keyboardRow = rowFor(DEEP_FILE)
if (keyboardRow !== undefined) {
  const seen = outlineCalls().length
  key(keyboardRow, 'Enter')
  await flush(8)
  check('Enter on a row does what a click does', outlineCalls().length > seen)
  // Space is checked on a different file: repeating the file Enter already
  // opened would reuse the same request and prove nothing about the key.
  const otherRow = rowFor('src/a.js')
  const seenSpace = outlineCalls().length
  if (otherRow !== undefined) key(otherRow, ' ')
  await flush(8)
  check('Space on a row does what a click does', outlineCalls().length > seenSpace, otherRow === undefined ? 'no second row' : outlineCalls().length - seenSpace + ' new outline calls')
}

root.unmount()
for (const dispose of disposers) dispose()

console.log(`affordances: ${checker.passed} checks passed`)
if (checker.failures.length > 0) {
  for (const failure of checker.failures) console.error(`FAIL ${failure.label}${failure.detail ? ` — ${failure.detail}` : ''}`)
  process.exitCode = 1
}
