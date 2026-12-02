// The ingest_traces surface, driven through the real client bundle in jsdom.
//
// The tool has a route (`POST /projects/:id/traces`) and now a panel: the sixth
// dossier tab. This suite opens the drawer, pastes a trace log, records it, and
// reads the answer the way a person would — plus the locale parity the contract
// requires for every new string.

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

// The host answers with what it actually recorded; one pair is deliberately
// unresolvable so the panel has a real unresolved row to show.
const INGEST_REPLY = { run: 'trace-42', pairs: 3, recorded: 2, unresolved: ['ghost → helper'] }

// Flipped by the rejection case below, so the same route can answer 400 once.
let rejectNextIngest = false

const ROUTES = [
  ['/status', () => ({ home: 'C:/tmp/loom', version: '9.9.9', recovery: null, settings: {}, projects: [PROJECT] })],
  ['/projects/demo/graph', () => ({ nodes: NODES, edges: EDGES, truncated: false, stats: STATS, scope: 'graph' })],
  ['/projects/demo/architecture', () => ({ project: PROJECT, architecture: { packages: [], routes: [], clusters: [], entryPoints: [], hotspots: [] } })],
  ['/projects/demo/adr', () => ({ adr: { sections: {}, note: '', updatedAt: null } })],
  ['/projects/demo/traces', () => (rejectNextIngest ? { __status: 400, error: 'pairs must contain at least one {from, to}', code: 'BAD_PAIRS' } : INGEST_REPLY)],
  ['/projects/demo', () => ({ project: PROJECT, run: null, stats: STATS, schema: { nodeLabels: ['File', 'Function'], edgeTypes: ['CALLS'] } })],
  ['/settings', () => ({ settings: { maxFiles: 4000, maxFileSizeKb: 512, maxNodes: 120000 }, defaults: {} })],
]

const calls = []
function fakeFetch(url, init) {
  const text = String(url)
  const method = (init && init.method) || 'GET'
  let body = null
  if (init && typeof init.body === 'string') {
    try {
      body = JSON.parse(init.body)
    } catch {
      body = init.body
    }
  }
  calls.push({ url: text, method, body })
  const path = text.replace(/^\/dsh-loom/, '')
  const route = ROUTES.find(([prefix]) => path === prefix || path.startsWith(`${prefix}?`))
  if (route === undefined) {
    return Promise.resolve({ ok: false, status: 404, text: async () => JSON.stringify({ error: `no route ${path}` }) })
  }
  const payload = route[1]()
  if (payload !== null && typeof payload === 'object' && payload.__status !== undefined) {
    const { __status, ...rest } = payload
    return Promise.resolve({ ok: false, status: __status, text: async () => JSON.stringify(rest) })
  }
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
const setValue = (element, value) => {
  const prototype = element.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(prototype, 'value').set
  setter.call(element, value)
  element.dispatchEvent(new window.Event('input', { bubbles: true }))
}
const tabNamed = (name) => [...container.querySelectorAll('.loom-tab[role="tab"]')].find((tab) => (tab.textContent || '').trim() === name)
const drawerButton = (label) => [...container.querySelectorAll('.loom-drawer button:not([role="tab"])')].find((button) => (button.textContent || '').trim() === label)
const ingestCalls = () => calls.filter((call) => call.url.includes('/traces'))

await flush(14)
check('the board renders', container.querySelector('.loom') !== null)

// --- the tab exists and is reachable -----------------------------------------
const dossierButton = [...container.querySelectorAll('button')].find((button) => (button.textContent || '').includes('Dossier'))
check('dossier button present', dossierButton !== undefined)
if (dossierButton !== undefined) dossierButton.click()
await flush(6)
check('dossier opens', container.querySelector('.loom-drawer') !== null)

const tabs = [...container.querySelectorAll('.loom-tab[role="tab"]')].map((tab) => (tab.textContent || '').trim())
check('traces is a dossier tab', tabs.includes('Traces'), tabs.join('|'))
check('the five original tabs survive', ['Trace', 'Outline', 'Schema', 'ADR', 'Settings'].every((name) => tabs.includes(name)), tabs.join('|'))

const tracesTab = tabNamed('Traces')
check('traces tab is addressable', tracesTab !== undefined)
if (tracesTab !== undefined) {
  tracesTab.click()
  await flush(6)
  check('traces tab becomes active', ((container.querySelector('.loom-tab.is-active') || {}).textContent || '').includes('Traces'))
}

// --- the panel asks for pairs, in the board's own language --------------------
const pairsInput = container.querySelector('textarea[aria-label="Observed call pairs"]')
check('the panel asks for pairs', pairsInput !== null)
check('the panel explains the line format', text().includes('one pair per line'))
check('the panel offers a run label', container.querySelector('input[aria-label="Run label"]') !== null)
check('the record button is present', drawerButton('Record') !== undefined)

// --- an empty submit is refused in place, without a request -------------------
const before = ingestCalls().length
if (drawerButton('Record') !== undefined) drawerButton('Record').click()
await flush(6)
check('an empty submit is refused', text().includes('Paste at least one pair first.'))
check('an empty submit sends nothing', ingestCalls().length === before, `${ingestCalls().length - before} request(s)`)

// --- a real paste: arrows, a count, a comment and a bad line ------------------
if (pairsInput !== null) {
  setValue(pairsInput, '# observed in the 09:12 run\ncastAll -> helper\ncastAll → helper x3\nnot a pair\n')
  const runInput = container.querySelector('input[aria-label="Run label"]')
  if (runInput !== null) setValue(runInput, 'trace-42')
  if (drawerButton('Record') !== undefined) drawerButton('Record').click()
  await flush(10)

  const sent = ingestCalls()
  check('the panel posts to the traces route', sent.length === 1 && sent[0].url === '/dsh-loom/projects/demo/traces', sent.map((call) => call.url).join(', '))
  check('the panel posts, it does not get', sent.length === 1 && sent[0].method === 'POST', sent.length === 1 ? sent[0].method : 'no call')
  const body = sent.length === 1 ? sent[0].body : null
  check('the body carries the parsed pairs', body !== null && Array.isArray(body.pairs) && body.pairs.length === 2, JSON.stringify(body))
  // Read through a guard: a parser regression must report a failed check, not
  // throw a TypeError that hides which assertion broke.
  const pairs = body !== null && Array.isArray(body.pairs) ? body.pairs : []
  const first = pairs[0] || {}
  const second = pairs[1] || {}
  check('the arrow and the unicode arrow both parse', first.from === 'castAll' && first.to === 'helper' && second.to === 'helper', JSON.stringify(pairs))
  check('an xN suffix becomes the count', second.count === 3, JSON.stringify(second))
  check('the run label is sent', body !== null && body.run === 'trace-42', JSON.stringify(body && body.run))
  check('a comment line is skipped, not sent', pairs.length > 0 && pairs.every((pair) => !pair.from.startsWith('#')), JSON.stringify(pairs))

  check('the answer names the run', text().includes('recorded 2 of 3 pair(s) under run “trace-42”'), text().slice(-400))
  check('the answer lists the unresolved pair', text().includes('ghost → helper'))
  check('the answer counts the unresolved rows', text().includes('unresolved 1'))
  check('the bad line is reported, not swallowed', text().includes('skipped 1 unreadable line(s)'), text().slice(-400))
}

// --- a blank run label is omitted so the host can stamp its own --------------
if (pairsInput !== null) {
  setValue(pairsInput, 'castAll -> helper')
  const runInput = container.querySelector('input[aria-label="Run label"]')
  if (runInput !== null) setValue(runInput, '   ')
  if (drawerButton('Record') !== undefined) drawerButton('Record').click()
  await flush(10)
  const sent = ingestCalls()
  const last = sent.length > 0 ? sent[sent.length - 1] : null
  check('a blank run label is not sent', last !== null && last.body !== null && last.body.run === undefined, JSON.stringify(last && last.body))
  check('a single pair still posts', last !== null && last.body.pairs.length === 1, JSON.stringify(last && last.body))
}

// --- text with no arrow at all is refused before the request -----------------
if (pairsInput !== null) {
  const before = ingestCalls().length
  setValue(pairsInput, 'just some prose\nand more prose')
  if (drawerButton('Record') !== undefined) drawerButton('Record').click()
  await flush(8)
  check('unreadable text is refused', text().includes('No readable pair in that text.'))
  check('unreadable text sends nothing', ingestCalls().length === before, `${ingestCalls().length - before} request(s)`)
}

// --- a host rejection is shown as the host's own words, not a generic error --
if (pairsInput !== null) {
  rejectNextIngest = true
  setValue(pairsInput, 'castAll -> helper')
  if (drawerButton('Record') !== undefined) drawerButton('Record').click()
  await flush(10)
  check('a rejected ingest surfaces the host message', text().includes('pairs must contain at least one {from, to}'), text().slice(-400))
  check('a rejected ingest shows no result line', !text().includes('recorded '), text().slice(-400))
  rejectNextIngest = false
}

// --- the keyboard reaches the sixth tab, and the fifth still works -----------
const keydown = (key) => window.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true }))
keydown('Escape')
await flush(4)
check('Escape closes the dossier', container.querySelector('.loom-drawer') === null)
keydown('d')
await flush(6)
check('d reopens the dossier', container.querySelector('.loom-drawer') !== null)
keydown('6')
await flush(6)
check('6 opens the traces tab', ((container.querySelector('.loom-tab.is-active') || {}).textContent || '').includes('Traces'))
keydown('5')
await flush(6)
check('5 still opens settings', ((container.querySelector('.loom-tab.is-active') || {}).textContent || '').includes('Settings'))
keydown('Escape')
await flush(4)

// --- no unrouted fetch, and the shortcut sheet names the new range -----------
check('no unrouted fetch', calls.every((call) => ROUTES.some(([prefix]) => call.url.replace(/^\/dsh-loom/, '').startsWith(prefix))), calls.filter((call) => !ROUTES.some(([prefix]) => call.url.replace(/^\/dsh-loom/, '').startsWith(prefix))).map((call) => call.url).join(', '))
keydown('?')
await flush(4)
check('the shortcut sheet names 1 – 6', text().includes('1 – 6'), text().slice(-300))
keydown('Escape')
await flush(4)

root.unmount()
for (const dispose of disposers) dispose()

// --- locale parity: every new string lives in both catalogues ---------------
const en = JSON.parse(await readFile(new URL('../locale/en.json', import.meta.url), 'utf8'))
const zh = JSON.parse(await readFile(new URL('../locale/zh.json', import.meta.url), 'utf8'))
const flatten = (value, prefix = '') =>
  Object.entries(value).flatMap(([key, entry]) =>
    entry !== null && typeof entry === 'object' ? flatten(entry, `${prefix}${key}.`) : [`${prefix}${key}`],
  )
const enKeys = flatten(en).sort()
const zhKeys = flatten(zh).sort()
check('locale key counts match', enKeys.length === zhKeys.length, `en=${enKeys.length} zh=${zhKeys.length}`)
check('locale key sets match', enKeys.join('|') === zhKeys.join('|'), enKeys.filter((key) => !zhKeys.includes(key)).join(', ') || zhKeys.filter((key) => !enKeys.includes(key)).join(', '))
check('the traces block exists in both', en.traces !== undefined && zh.traces !== undefined)
check('the traces block has the same keys', Object.keys(en.traces || {}).sort().join('|') === Object.keys(zh.traces || {}).sort().join('|'), `${Object.keys(en.traces || {}).join(',')} vs ${Object.keys(zh.traces || {}).join(',')}`)
check('every traces string is translated', Object.keys(en.traces || {}).every((key) => typeof zh.traces[key] === 'string' && zh.traces[key].trim() !== '' && zh.traces[key] !== en.traces[key]), Object.keys(en.traces || {}).filter((key) => zh.traces[key] === en.traces[key]).join(', '))
// The tab label is a string the drawer renders, so it belongs in the catalogue
// beside the five tabs that came before it.
check('the traces tab label is catalogued', en.tabs !== undefined && en.tabs.traces === 'Traces' && typeof zh.tabs.traces === 'string' && zh.tabs.traces !== '', `${en.tabs && en.tabs.traces} / ${zh.tabs && zh.tabs.traces}`)

// The panel renders English literals (CONTRACTS §6); each one must be a value
// in the catalogue, otherwise the later translation pass has nothing to key on.
const literals = ['Observed calls', 'Observed call pairs', 'Run label (optional)', 'Record', 'recording…', 'Paste at least one pair first.', 'No readable pair in that text.', 'every endpoint resolved']
const enValues = Object.values(en.traces || {})
check('every rendered literal is catalogued', literals.every((literal) => enValues.includes(literal)), literals.filter((literal) => !enValues.includes(literal)).join(' | '))

console.log(`ingest-ui: ${checker.passed} checks passed`)
if (checker.failures.length > 0) {
  for (const failure of checker.failures) console.error(`FAIL ${failure.label}${failure.detail ? ` — ${failure.detail}` : ''}`)
  process.exitCode = 1
}
