// Browse must open the host's own folder dialog.
//
// The panel used to open its own listing, because the browser's
// showDirectoryPicker() hands back a handle and never a path — and the host
// needs an absolute path to index. The host composes a real chooser
// (uiWorkspace.pickDirectory), so Browse calls it and the in-panel listing
// stays as the fallback for a host that has none.
//
// This suite renders the shipped bundle in jsdom with a fake uiWorkspace and
// drives the button the way a person does: click Browse, get a path back, see
// it land in the field and reach the host as an inspect request.

import { readFile } from 'node:fs/promises'
import { JSDOM } from 'jsdom'
import { createChecker } from './harness.mjs'

const checker = createChecker()
const { check } = checker

const PROJECT = {
  id: 'demo',
  name: 'demo',
  root: '/work/demo',
  createdAt: Date.now() - 86400000,
  updatedAt: Date.now() - 60000,
  status: 'idle',
  lastIndexedAt: Date.now() - 60000,
  durationMs: 4200,
  files: 6,
  nodes: 4,
  edges: 3,
  languages: { javascript: 6 },
  error: '',
  settings: {},
  skipped: [],
  extractorErrors: [],
  warnings: [],
  truncated: false,
}

const calls = []
const inspected = []
async function fakeFetch(url, init) {
  const text = String(url)
  calls.push({ url: text, method: (init && init.method) || 'GET', body: init && init.body })
  const path = text.replace(/^\/dsh-loom/, '')
  const answer = (payload) => Promise.resolve({ ok: true, status: 200, text: async () => JSON.stringify(payload) })
  if (path === '/status') return answer({ home: '/tmp/loom', version: '9.9.9', recovery: null, settings: {}, projects: [PROJECT] })
  if (path.startsWith('/fs/list')) {
    return answer({ path: '/work', name: 'work', parent: '/', entries: [{ name: 'demo', path: '/work/demo', hidden: false }], folders: 1, files: 0, roots: [{ label: 'Home', path: '/home/demo' }], markers: [], code: 'ok', reason: '' })
  }
  if (path === '/projects/inspect') {
    const body = init && init.body ? JSON.parse(init.body) : {}
    inspected.push(body.root)
    return answer({ root: body.root, indexable: true, files: 6, bytes: 4096, languages: [{ language: 'javascript', files: 6 }], warnings: [], code: 'ok', reason: '' })
  }
  if (path.startsWith('/projects/demo/graph')) {
    return answer({ nodes: [], edges: [], truncated: false, stats: { nodes: 0, edges: 0, symbols: 0, files: 0, byLabel: {}, byType: {}, topFiles: [] }, scope: 'graph' })
  }
  if (path === '/projects/demo') {
    return answer({ project: PROJECT, run: null, stats: { nodes: 4, edges: 3, symbols: 3, files: 6, byLabel: {}, byType: {}, topFiles: [] }, schema: { nodeLabels: [], edgeTypes: [] } })
  }
  if (path.startsWith('/projects/demo/architecture')) {
    return answer({ project: PROJECT, architecture: { packages: [], routes: [], clusters: [], entryPoints: [], hotspots: [] } })
  }
  if (path.startsWith('/projects/demo/adr')) return answer({ adr: { sections: {}, note: '', updatedAt: null } })
  if (path === '/settings') return answer({ settings: { maxFiles: 4000, maxFileSizeKb: 512, maxNodes: 120000 }, defaults: {} })
  return Promise.resolve({ ok: false, status: 404, text: async () => JSON.stringify({ error: `no route ${path}` }) })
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

const React = (await import('react')).default
const { createRoot } = await import('react-dom/client')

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

// The fake host chooser. Each entry is what the next pickDirectory() call does:
// a path, a cancel (null), or a throw.
const picks = []
let pickCalls = 0
const uiWorkspace = {
  async pickDirectory() {
    pickCalls += 1
    const next = picks.length > 0 ? picks.shift() : null
    if (next instanceof Error) throw next
    return next
  },
}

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
module_.apply({
  get(name) {
    if (name === 'slots') return slots
    if (name === 'uiWorkspace') return uiWorkspace
    return undefined
  },
  effect(fn) {
    const dispose = fn()
    disposers.push(dispose)
    return dispose
  },
  on() {
    return () => {}
  },
})

const main = registered.find((entry) => entry.spec.name === 'main').component
const container = document.getElementById('root')
const root = createRoot(container)
root.render(React.createElement(main))

const flush = async (rounds = 10) => {
  for (let index = 0; index < rounds; index += 1) await new Promise((resolve) => setTimeout(resolve, 20))
}
const text = () => container.textContent || ''
const button = (label) => [...container.querySelectorAll('button')].find((entry) => (entry.textContent || '').trim() === label)
const rootField = () => container.querySelector('input[placeholder="D:\\\\path\\\\to\\\\repo"]') || container.querySelector('input[placeholder^="D:"]')
const picker = () => container.querySelector('.loom-picker')

await flush(14)
check('the board renders', container.querySelector('.loom') !== null)

const browse = button('Browse')
check('the add-project panel offers Browse', browse !== undefined)
check('Browse says it opens the system dialog', browse !== undefined && (browse.getAttribute('title') || '').includes('system folder dialog'), browse && browse.getAttribute('title'))

// --- a chosen folder lands in the field and reaches the host -----------------
picks.push('D:\\work\\chosen')
if (browse !== undefined) browse.click()
await flush(14)

check('Browse asked the host for a folder', pickCalls === 1, `pickCalls=${pickCalls}`)
check('Browse did not open the in-panel listing', picker() === null)
check('the chosen path is in the root field', rootField() !== null && rootField().value === 'D:\\work\\chosen', rootField() && rootField().value)
check('the chosen folder is read without indexing', inspected.includes('D:\\work\\chosen'), inspected.join('|'))
check('no index request was made', calls.every((entry) => !entry.url.includes('/projects/index')))
check('the folder is remembered as a recent root', (window.localStorage.getItem('loom.prefs.v1') || '').includes('chosen'), window.localStorage.getItem('loom.prefs.v1'))

// --- cancelling changes nothing ----------------------------------------------
const before = rootField() !== null ? rootField().value : ''
const callsBefore = calls.length
picks.push(null)
if (browse !== undefined) browse.click()
await flush(12)
check('cancelling leaves the field alone', rootField() !== null && rootField().value === before, rootField() && rootField().value)
check('cancelling makes no request', calls.length === callsBefore, `${callsBefore} -> ${calls.length}`)
check('cancelling shows no error', !text().includes('could not open'), text().slice(-200))
check('cancelling does not open the listing', picker() === null)

// --- a chooser that throws is reported, and the listing takes over -----------
picks.push(new Error('the dialog is already open'))
if (browse !== undefined) browse.click()
await flush(14)
check('a failed dialog is reported', text().includes('the folder dialog could not open'), text().slice(-260))
check('the failure names the reason', text().includes('the dialog is already open'), text().slice(-260))
check('the listing opens instead of leaving the reader stuck', picker() !== null)
check('the field keeps its value after a failure', rootField() === null || rootField().value === before)

// --- a host with no chooser keeps the in-panel listing -----------------------
// Same bundle, a ctx without uiWorkspace: the fallback has to be the listing,
// not a dead button.
const registered2 = []
const slots2 = {
  inject(name, factory) {
    factory()
    return () => {}
  },
  register(spec, component) {
    registered2.push({ spec, component })
    return () => {}
  },
}
const disposers2 = []
module_.apply({
  get(name) {
    return name === 'slots' ? slots2 : undefined
  },
  effect(fn) {
    const dispose = fn()
    disposers2.push(dispose)
    return dispose
  },
  on() {
    return () => {}
  },
})
const main2 = registered2.find((entry) => entry.spec.name === 'main').component
const container2 = document.createElement('div')
document.body.appendChild(container2)
const root2 = createRoot(container2)
root2.render(React.createElement(main2))
await flush(14)
const browse2 = [...container2.querySelectorAll('button')].find((entry) => (entry.textContent || '').trim() === 'Browse')
check('a host without a chooser still offers Browse', browse2 !== undefined)
check('and says it browses the filesystem', browse2 !== undefined && (browse2.getAttribute('title') || '').includes('Browse the filesystem'), browse2 && browse2.getAttribute('title'))
if (browse2 !== undefined) browse2.click()
await flush(12)
check('the in-panel listing opens as the fallback', container2.querySelector('.loom-picker') !== null)

// --- a chooser composed after the panel mounts is still found ----------------
// uiWorkspace is resolved per call, not cached at apply() time: a host that
// composes the service a moment after the panel mounts must not leave Browse
// stuck on the fallback listing for the life of the page.
const registered3 = []
const slots3 = {
  inject(name, factory) {
    factory()
    return () => {}
  },
  register(spec, component) {
    registered3.push({ spec, component })
    return () => {}
  },
}
const disposers3 = []
let lateService = undefined
const latePicks = []
module_.apply({
  get(name) {
    if (name === 'slots') return slots3
    if (name === 'uiWorkspace') return lateService
    return undefined
  },
  effect(fn) {
    const dispose = fn()
    disposers3.push(dispose)
    return dispose
  },
  on() {
    return () => {}
  },
})
const main3 = registered3.find((entry) => entry.spec.name === 'main').component
const container3 = document.createElement('div')
document.body.appendChild(container3)
const root3 = createRoot(container3)
root3.render(React.createElement(main3))
await flush(14)
const browse3 = [...container3.querySelectorAll('button')].find((entry) => (entry.textContent || '').trim() === 'Browse')
check('before the service exists, Browse offers the listing', browse3 !== undefined && (browse3.getAttribute('title') || '').includes('Browse the filesystem'), browse3 && browse3.getAttribute('title'))
lateService = {
  async pickDirectory() {
    latePicks.push(Date.now())
    return 'D:\\work\\late'
  },
}
if (browse3 !== undefined) browse3.click()
await flush(14)
check('a chooser composed after mount is used', latePicks.length === 1, `latePicks=${latePicks.length}`)
check('the late chooser did not open the listing', container3.querySelector('.loom-picker') === null)
check('the late chooser path reaches the host', inspected.includes('D:\\work\\late'), inspected.join('|'))

root.unmount()
root2.unmount()
root3.unmount()
for (const dispose of disposers) dispose()
for (const dispose of disposers2) dispose()
for (const dispose of disposers3) dispose()

console.log(`native-picker: ${checker.passed} checks passed`)
if (checker.failures.length > 0) {
  for (const failure of checker.failures) console.error(`FAIL ${failure.label}${failure.detail ? ` — ${failure.detail}` : ''}`)
  process.exitCode = 1
}
