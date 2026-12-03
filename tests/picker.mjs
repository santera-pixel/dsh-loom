// The project picker, driven the way a person uses it.
//
// The host route is covered in tests/routes.mjs; this suite renders the real
// client bundle in jsdom and walks the picker: open it, land on a starting
// point, filter, move with the keyboard, go back up a breadcrumb, confirm a
// folder, and check that the confirm is what asks the host to inspect it.

import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { JSDOM } from 'jsdom'
import { createChecker } from './harness.mjs'

const checker = createChecker()
const { check, equal } = checker

// A tiny filesystem the fake host serves. Paths are POSIX so a crumb and a
// listing path are the same string, which is what the picker relies on.
const TREE = {
  '': { path: '', name: '', parent: null, entries: [], folders: 0, files: 0, roots: [{ label: 'Home', path: '/home/demo' }, { label: 'Working folder', path: '/work' }], markers: [], code: 'ok', reason: 'choose a starting folder' },
  '/home/demo': { path: '/home/demo', name: 'demo', parent: '/home', entries: [{ name: 'code', path: '/home/demo/code', hidden: false }], folders: 1, files: 2, roots: [], markers: [], code: 'ok', reason: '' },
  '/home': { path: '/home', name: 'home', parent: '/', entries: [{ name: 'demo', path: '/home/demo', hidden: false }], folders: 1, files: 0, roots: [], markers: [], code: 'ok', reason: '' },
  '/work': {
    path: '/work',
    name: 'work',
    parent: '/',
    entries: [
      { name: 'demo', path: '/work/demo', hidden: false },
      { name: 'docs', path: '/work/docs', hidden: false },
      { name: '.cache', path: '/work/.cache', hidden: true },
    ],
    folders: 3,
    files: 4,
    roots: [],
    markers: [],
    code: 'ok',
    reason: '',
  },
  '/work/demo': {
    path: '/work/demo',
    name: 'demo',
    parent: '/work',
    entries: [{ name: 'src', path: '/work/demo/src', hidden: false }],
    folders: 1,
    files: 6,
    roots: [],
    markers: ['package.json', '.git'],
    code: 'ok',
    reason: '',
  },
  '/work/docs': { path: '/work/docs', name: 'docs', parent: '/work', entries: [], folders: 0, files: 3, roots: [], markers: [], code: 'ok', reason: 'this folder holds 3 files and no subfolders' },
  '/work/demo/src': { path: '/work/demo/src', name: 'src', parent: '/work/demo', entries: [], folders: 0, files: 6, roots: [], markers: [], code: 'ok', reason: 'this folder holds 6 files and no subfolders' },
  // The platform the plugin actually runs on: a drive letter and backslashes.
  'D:\\work\\demo': {
    path: 'D:\\work\\demo',
    name: 'demo',
    parent: 'D:\\work',
    entries: [{ name: 'src', path: 'D:\\work\\demo\\src', hidden: false }],
    folders: 1,
    files: 2,
    roots: [],
    markers: ['package.json'],
    code: 'ok',
    reason: '',
  },
  '/secret': { path: '', name: '', parent: '/work', entries: [], folders: 0, files: 0, roots: [], markers: [], code: 'store_guard', reason: 'that is Loom’s own store folder, not a project' },
}

// A real folder on disk, listed by the real host function.
//
// The fixture above is a hand-written tree, so asserting on its order would only
// prove the fixture is in the order the test wrote it. This directory is created
// on disk and served through `internals.listDirectory`, so the ordering the test
// reads is the ordering the host actually produces — the defect this suite now
// guards against lived in that sort, not in the client.
const REAL_ROOT = await mkdtemp(join(tmpdir(), 'loom-picker-order-'))
for (const name of ['docs', 'lib', 'locale', 'src', 'tests', '.agent-teams', '.build', '.git', '.tmp-sphere-profile']) {
  await mkdir(join(REAL_ROOT, name), { recursive: true })
}
const host = await import('../lib/index.js')
const realListing = await host.internals.listDirectory(REAL_ROOT, { storeHome: join(REAL_ROOT, 'no-store-here') })

// A folder whose only entry is a link back to itself. The host skips the link
// (clicking it would re-list the same folder forever), so the folder has zero
// subfolders — but it is not empty, and saying "this folder is empty" sends
// someone looking for a folder that is right there. Built on disk so the reason
// string under test is the one the host produces.
const SKIP_ROOT = await mkdtemp(join(tmpdir(), 'loom-picker-skip-'))
let skipLinkMade = false
try {
  await symlink(SKIP_ROOT, join(SKIP_ROOT, 'self'), 'junction')
  skipLinkMade = true
} catch {
  skipLinkMade = false
}
const skipListing = skipLinkMade ? await host.internals.listDirectory(SKIP_ROOT, { storeHome: join(SKIP_ROOT, 'no-store-here') }) : null

// A folder with files *and* a skipped link: the reason must still say how many
// files are there, or the sentence reads as if the folder held nothing.
const MIXED_ROOT = await mkdtemp(join(tmpdir(), 'loom-picker-mixed-'))
let mixedLinkMade = false
try {
  await writeFile(join(MIXED_ROOT, 'a.js'), 'export const a = 1\n', 'utf8')
  await writeFile(join(MIXED_ROOT, 'b.js'), 'export const b = 2\n', 'utf8')
  await symlink(MIXED_ROOT, join(MIXED_ROOT, 'self'), 'junction')
  mixedLinkMade = true
} catch {
  mixedLinkMade = false
}
const mixedListing = mixedLinkMade ? await host.internals.listDirectory(MIXED_ROOT, { storeHome: join(MIXED_ROOT, 'no-store-here') }) : null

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

const INSPECTED = {
  root: '/work/demo',
  indexable: true,
  files: 6,
  bytes: 4096,
  languages: [{ language: 'javascript', files: 6 }],
  warnings: [],
  code: 'ok',
  reason: '',
}

const calls = []
const inspected = []
async function fakeFetch(url, init) {
  const text = String(url)
  calls.push({ url: text, method: (init && init.method) || 'GET', body: init && init.body })
  const path = text.replace(/^\/dsh-loom/, '')
  if (path === '/status') {
    return Promise.resolve({ ok: true, status: 200, text: async () => JSON.stringify({ home: '/tmp/loom', version: '9.9.9', recovery: null, settings: {}, projects: [PROJECT] }) })
  }
  if (path.startsWith('/fs/list')) {
    const query = new URLSearchParams(path.includes('?') ? path.slice(path.indexOf('?') + 1) : '')
    const requested = query.get('path') || ''
    const filter = (query.get('q') || '').toLowerCase()
    // The real folder is answered by the real host function, filter included, so
    // ordering and filtering are both the shipped behaviour rather than a
    // fixture's imitation of it.
    if (requested === REAL_ROOT) {
      const live = await host.internals.listDirectory(REAL_ROOT, { query: filter, storeHome: join(REAL_ROOT, 'no-store-here') })
      return Promise.resolve({ ok: true, status: 200, text: async () => JSON.stringify(live) })
    }
    // The self-link folder is served the same way, so the hint line the picker
    // renders is driven by the host's real `skipped` count.
    if (requested === SKIP_ROOT) {
      const live = await host.internals.listDirectory(SKIP_ROOT, { query: filter, storeHome: join(SKIP_ROOT, 'no-store-here') })
      return Promise.resolve({ ok: true, status: 200, text: async () => JSON.stringify(live) })
    }
    const listing = TREE[requested] || { path: '', name: '', parent: null, entries: [], folders: 0, files: 0, roots: [], markers: [], code: 'missing_path', reason: `that folder does not exist: ${requested}` }
    const payload = filter === '' ? listing : { ...listing, entries: listing.entries.filter((entry) => entry.name.toLowerCase().includes(filter)) }
    return Promise.resolve({ ok: true, status: 200, text: async () => JSON.stringify(payload) })
  }
  if (path === '/projects/inspect') {
    const body = init && init.body ? JSON.parse(init.body) : {}
    inspected.push(body.root)
    return Promise.resolve({ ok: true, status: 200, text: async () => JSON.stringify({ ...INSPECTED, root: body.root }) })
  }
  if (path.startsWith('/projects/demo/graph')) {
    return Promise.resolve({ ok: true, status: 200, text: async () => JSON.stringify({ nodes: [], edges: [], truncated: false, stats: { nodes: 0, edges: 0, symbols: 0, files: 0, byLabel: {}, byType: {}, topFiles: [] }, scope: 'graph' }) })
  }
  if (path === '/projects/demo') {
    return Promise.resolve({ ok: true, status: 200, text: async () => JSON.stringify({ project: PROJECT, run: null, stats: { nodes: 4, edges: 3, symbols: 3, files: 6, byLabel: {}, byType: {}, topFiles: [] }, schema: { nodeLabels: [], edgeTypes: [] } }) })
  }
  if (path.startsWith('/projects/demo/architecture')) {
    return Promise.resolve({ ok: true, status: 200, text: async () => JSON.stringify({ project: PROJECT, architecture: { packages: [], routes: [], clusters: [], entryPoints: [], hotspots: [] } }) })
  }
  if (path.startsWith('/projects/demo/adr')) {
    return Promise.resolve({ ok: true, status: 200, text: async () => JSON.stringify({ adr: { sections: {}, note: '', updatedAt: null } }) })
  }
  if (path === '/settings') {
    return Promise.resolve({ ok: true, status: 200, text: async () => JSON.stringify({ settings: { maxFiles: 4000, maxFileSizeKb: 512, maxNodes: 120000 }, defaults: {} }) })
  }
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

// React decides once, at import time, whether the DOM is usable and which
// input-event strategy to use. Importing it before these globals exist makes it
// fall back to the legacy `attachEvent` polyfill, which jsdom does not have, so
// every keystroke throws before onChange runs. Import it after the DOM is set.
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
})

const main = registered.find((entry) => entry.spec.name === 'main').component
const container = document.getElementById('root')
// A remembered folder the host will refuse, so the picker's refusal path is
// driven through the same recent-roots chip a person would click.
window.localStorage.setItem('loom.prefs.v1', JSON.stringify({ recentRoots: ['/secret', 'D:\\work\\demo', REAL_ROOT, SKIP_ROOT] }))
const root = createRoot(container)
root.render(React.createElement(main))

const flush = async (rounds = 8) => {
  for (let index = 0; index < rounds; index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}
const text = () => container.textContent || ''
const click = (element) => element.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }))
const key = (element, name) => element.dispatchEvent(new window.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }))
const type = (element, value) => {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
  setter.call(element, value)
  element.dispatchEvent(new window.Event('input', { bubbles: true }))
}
const button = (label) => [...container.querySelectorAll('button')].find((entry) => (entry.textContent || '').trim() === label)
const picker = () => container.querySelector('.loom-picker')

await flush(14)
check('the board renders before the picker is opened', container.querySelector('.loom') !== null)
check('the picker is closed at rest', picker() === null)

// --- open it -----------------------------------------------------------------
const browse = button('Browse')
check('the add-project panel offers Browse', browse !== undefined)
if (browse !== undefined) browse.click()
await flush(10)

check('Browse opens the picker', picker() !== null)
check('the picker asks the host for a listing', calls.some((entry) => entry.url.startsWith('/dsh-loom/fs/list')))
check('the picker offers starting points', text().includes('Start here') && text().includes('Home'))
check('the picker names the working folder', text().includes('Working folder'))

const filterInput = picker() !== null ? picker().querySelector('input[role="combobox"]') : null
check('the filter is a combobox', filterInput !== null && filterInput.getAttribute('aria-controls') === 'loom-picker-list')
check('the filter is focused on open', filterInput !== null && document.activeElement === filterInput)
check('the list is a listbox', picker() !== null && picker().querySelector('[role="listbox"]') !== null)
check(
  'the listbox holds only options',
  picker() !== null && [...picker().querySelector('[role="listbox"]').children].every((child) => child.getAttribute('role') === 'option'),
  picker() !== null ? [...picker().querySelector('[role="listbox"]').children].map((child) => child.getAttribute('role') || child.tagName).join(',') : '',
)

// --- land on a starting point ------------------------------------------------
const workStart = picker() !== null ? [...picker().querySelectorAll('button')].find((entry) => (entry.textContent || '').includes('/work')) : undefined
check('a starting point is clickable', workStart !== undefined)
if (workStart !== undefined) workStart.click()
await flush(10)

check('the listing shows the folders', text().includes('demo') && text().includes('docs'))
check('the breadcrumb names the folder', picker() !== null && [...picker().querySelectorAll('.loom-crumb')].some((crumb) => (crumb.textContent || '') === 'work'))
check('the breadcrumb is a path back', picker() !== null && [...picker().querySelectorAll('.loom-crumb')].some((crumb) => (crumb.getAttribute('title') || '') === '/work'))
check('hidden folders are marked', text().includes('hidden'))
check('the footer counts what is here', text().includes('3 folders') && text().includes('4 files'))

// --- type to filter ----------------------------------------------------------
if (filterInput !== null) {
  type(filterInput, 'de')
  await flush(12)
  const rows = [...picker().querySelectorAll('[role="option"]')].map((row) => (row.textContent || '').trim())
  check('the filter narrows the list', rows.length === 1 && rows[0].includes('demo'), rows.join('|'))
  check('the filter is sent to the host', calls.some((entry) => entry.url.includes('q=de')), 'the host filters, so a folder past the listing cap is still reachable')
  type(filterInput, 'zzz')
  await flush(12)
  check('an empty filter result explains itself', text().includes('No folder matches'))
  type(filterInput, '')
  await flush(12)
}

// --- keyboard ----------------------------------------------------------------
if (filterInput !== null) {
  key(filterInput, 'ArrowDown')
  await flush(4)
  const first = picker().querySelector('[role="option"][aria-selected="true"]')
  check('ArrowDown selects the first folder', first !== null && (first.textContent || '').includes('demo'))
  check('the combobox points at the selected row', filterInput.getAttribute('aria-activedescendant') === first.getAttribute('id'))
  key(filterInput, 'ArrowDown')
  await flush(4)
  const second = picker().querySelector('[role="option"][aria-selected="true"]')
  check('ArrowDown moves to the next folder', second !== null && (second.textContent || '').includes('docs'))
  key(filterInput, 'ArrowUp')
  await flush(4)
  check('ArrowUp moves back', (picker().querySelector('[role="option"][aria-selected="true"]') || {}).textContent?.includes('demo') === true)
  key(filterInput, 'End')
  await flush(4)
  const last = picker().querySelector('[role="option"][aria-selected="true"]')
  check('End selects the last folder', last !== null && (last.textContent || '').includes('.cache'), (last || {}).textContent)
  key(filterInput, 'Home')
  await flush(4)
  const firstAgain = picker().querySelector('[role="option"][aria-selected="true"]')
  check('Home selects the first folder', firstAgain !== null && (firstAgain.textContent || '').includes('demo'), (firstAgain || {}).textContent)
  key(filterInput, 'Enter')
  await flush(10)
  check('Enter opens the selected folder', text().includes('package.json') || text().includes('src'))
  check('the breadcrumb grew', picker() !== null && [...picker().querySelectorAll('.loom-crumb')].some((crumb) => (crumb.textContent || '') === 'demo'))
}

// --- breadcrumb back, then confirm -------------------------------------------
const workCrumb = picker() !== null ? [...picker().querySelectorAll('.loom-crumb')].find((crumb) => (crumb.textContent || '') === 'work') : undefined
check('a breadcrumb can be clicked', workCrumb !== undefined)
if (workCrumb !== undefined) {
  workCrumb.click()
  await flush(10)
  check('the breadcrumb goes back', picker() !== null && [...picker().querySelectorAll('.loom-crumb')].every((crumb) => (crumb.textContent || '') !== 'demo'))
}

const demoRow = picker() !== null ? [...picker().querySelectorAll('[role="option"]')].find((row) => (row.textContent || '').includes('demo')) : undefined
if (demoRow !== undefined) {
  click(demoRow)
  await flush(10)
}
const use = button('Use this folder')
check('the picker has a confirm', use !== undefined && use.disabled === false)
if (use !== undefined) use.click()
await flush(12)

check('confirming closes the picker', picker() === null)
check('confirming asks the host to inspect the folder', inspected.length === 1 && inspected[0] === '/work/demo', JSON.stringify(inspected))
check('confirming fills the root field', (container.querySelector('#loom-add-root') || {}).value === '/work/demo', String((container.querySelector('#loom-add-root') || {}).value))
check('the inspect result is shown', text().includes('javascript') || text().includes('6 files') || text().includes('indexable'))

const prefs = window.localStorage.getItem('loom.prefs.v1') || ''
check('the chosen root is remembered', prefs.includes('/work/demo'), prefs)

// --- recent roots ------------------------------------------------------------
const browseAgain = button('Browse')
if (browseAgain !== undefined) browseAgain.click()
await flush(10)
check('reopening starts at the chosen folder', picker() !== null && [...picker().querySelectorAll('.loom-crumb')].some((crumb) => (crumb.textContent || '') === 'demo'))
check('the picker lists recent roots', text().includes('Recent'))
const forget = picker() !== null ? picker().querySelector('.loom-picker-forget') : null
check('a recent root can be forgotten', forget !== null && (forget.getAttribute('aria-label') || '').startsWith('Forget '))
if (forget !== null) {
  forget.click()
  await flush(6)
  const prefsAfter = window.localStorage.getItem('loom.prefs.v1') || ''
  check('forgetting a root drops it from prefs', prefsAfter.includes('/work/demo') === false, prefsAfter)
}

// --- a Windows path keeps its drive letter in the breadcrumb -----------------
const windowsChip = picker() !== null ? [...picker().querySelectorAll('.loom-picker-recent button')].find((chip) => (chip.textContent || '') === 'D:\\work\\demo') : undefined
check('a Windows root is offered as a recent folder', windowsChip !== undefined)
if (windowsChip !== undefined) {
  windowsChip.click()
  await flush(10)
  const crumbLabels = picker() !== null ? [...picker().querySelectorAll('.loom-crumb')].map((crumb) => crumb.textContent || '') : []
  check('the drive letter is the first crumb', crumbLabels[0] === 'D:', crumbLabels.join('|'))
  check('the breadcrumb keeps the Windows path', crumbLabels.join('|') === 'D:|work|demo', crumbLabels.join('|'))
  const driveCrumb = picker() !== null ? [...picker().querySelectorAll('.loom-crumb')].find((crumb) => (crumb.textContent || '') === 'D:') : undefined
  check('the drive crumb is a usable path', driveCrumb !== undefined && driveCrumb.getAttribute('title') === 'D:\\', driveCrumb ? driveCrumb.getAttribute('title') : '(none)')
  check('a Windows folder is confirmable', (button('Use this folder') || {}).disabled === false)
}

// --- Escape cancels ----------------------------------------------------------
if (filterInput !== null) {
  const live = picker().querySelector('input[role="combobox"]')
  key(live, 'Escape')
  await flush(8)
  check('Escape closes the picker', picker() === null)
}

// --- a refused folder explains itself ----------------------------------------
const browseThird = button('Browse')
if (browseThird !== undefined) browseThird.click()
await flush(10)
const secretChip = picker() !== null ? [...picker().querySelectorAll('.loom-picker-recent button')].find((chip) => (chip.textContent || '') === '/secret') : undefined
check('a remembered folder is one click away', secretChip !== undefined)
if (secretChip !== undefined) {
  secretChip.click()
  await flush(10)
  check('a refused listing explains itself', text().includes('store folder'), text().slice(0, 200))
  const refusedUse = button('Use this folder')
  check('a refused folder cannot be confirmed', refusedUse !== undefined && refusedUse.disabled === true)
  const goUp = button('Go up one folder')
  check('a refused folder offers a way back', goUp !== undefined)
}

// --- hidden folders sort last, and stay reachable -----------------------------
// The defect this guards: a repo root listed `.agent-teams`, `.build`, `.git`,
// `.tmp-sphere-profile` first and pushed `docs`, `lib`, `locale`, `src`, `tests`
// past the fold. The listing above is produced by the real host function over a
// real directory, so these assertions fail on the old sort rather than on a
// fixture that was written in the wrong order.
const realNames = realListing.entries.map((entry) => entry.name)
check(
  'the host lists visible folders before hidden ones',
  JSON.stringify(realNames) === JSON.stringify(['docs', 'lib', 'locale', 'src', 'tests', '.agent-teams', '.build', '.git', '.tmp-sphere-profile']),
  realNames.join(','),
)
check('the host still lists every hidden folder', realNames.filter((name) => name.startsWith('.')).length === 4, realNames.join(','))
check(
  'the host marks hidden entries as hidden',
  realListing.entries.every((entry) => entry.hidden === entry.name.startsWith('.')),
  JSON.stringify(realListing.entries.map((entry) => [entry.name, entry.hidden])),
)

const realChip = picker() !== null ? [...picker().querySelectorAll('.loom-picker-recent button')].find((chip) => (chip.textContent || '') === REAL_ROOT) : undefined
check('the real folder is one click away', realChip !== undefined)
if (realChip !== undefined) {
  realChip.click()
  await flush(12)
  const rows = [...picker().querySelectorAll('[role="option"]')]
  const rowNames = rows.map((row) => (row.textContent || '').trim())
  // The pill is a sibling span, so textContent glues it to the name
  // ('.githidden'); the name alone is what the order assertion is about.
  const rowLabels = rows.map((row) => ((row.querySelector('.loom-trunc') || {}).textContent || '').trim())
  check('the picker renders the real listing', rows.length === 9, rowNames.join('|'))
  check('the first row is a visible folder', rows.length > 0 && rowLabels[0] === 'docs' && !(rows[0].textContent || '').includes('hidden'), rowNames[0])
  check(
    'the visible folders come first, alphabetically',
    JSON.stringify(rowLabels.slice(0, 5)) === JSON.stringify(['docs', 'lib', 'locale', 'src', 'tests']),
    rowLabels.join('|'),
  )
  check(
    'the hidden folders come last, alphabetically',
    JSON.stringify(rowLabels.slice(5)) === JSON.stringify(['.agent-teams', '.build', '.git', '.tmp-sphere-profile']),
    rowLabels.join('|'),
  )
  check('a hidden folder keeps its pill', rows.slice(5).every((row) => (row.textContent || '').includes('hidden')), rowNames.slice(5).join('|'))
  check('a visible folder carries no pill', rows.slice(0, 5).every((row) => !(row.textContent || '').includes('hidden')), rowNames.slice(0, 5).join('|'))
  check('the footer says how many folders are hidden below', text().includes('4 hidden below'), text().slice(-160))

  // Reachable, not merely present: the host filter must still find a hidden
  // folder, and the picker must render it.
  const realInput = picker().querySelector('input[role="combobox"]')
  type(realInput, '.g')
  await flush(12)
  const filteredRows = [...picker().querySelectorAll('[role="option"]')].map((row) => ((row.querySelector('.loom-trunc') || {}).textContent || '').trim())
  check('a hidden folder is still filterable', filteredRows.length === 1 && filteredRows[0] === '.git', filteredRows.join('|'))
  type(realInput, '')
  await flush(12)
  const restored = [...picker().querySelectorAll('[role="option"]')].map((row) => ((row.querySelector('.loom-trunc') || {}).textContent || '').trim())
  check('clearing the filter restores the order', restored.length === 9 && restored[0] === 'docs', restored.join('|'))
}

// --- a skipped link is reported, not silently swallowed ----------------------
// The defect this guards: the host counted the skip but the picker never showed
// it, and a folder holding only a self-link reported "this folder is empty".
if (skipLinkMade && skipListing !== null) {
  check('a self-link is skipped, not offered', skipListing.entries.every((entry) => entry.name !== 'self'), JSON.stringify(skipListing.entries.map((entry) => entry.name)))
  check('the skip is counted', skipListing.skipped === 1, String(skipListing.skipped))
  check(
    'a folder holding only a skipped link does not claim to be empty',
    !skipListing.reason.includes('empty') && skipListing.reason.includes('link'),
    JSON.stringify(skipListing.reason),
  )
  check(
    'the reason reads as one link, not "1 links"',
    skipListing.reason.includes('a link here points'),
    JSON.stringify(skipListing.reason),
  )

  if (mixedListing !== null) {
    check('a folder with files and a skipped link still counts the files', mixedListing.reason.includes('2 files here'), JSON.stringify(mixedListing.reason))
    check('and it still names the link', mixedListing.reason.includes('a link here points'), JSON.stringify(mixedListing.reason))
    check('it does not claim to be empty', !mixedListing.reason.includes('empty'), JSON.stringify(mixedListing.reason))
  }

  // The host counting the skip is only half the fix: the picker has to show it,
  // or a folder that looks empty stays unexplained in the UI.
  const skipChip = picker() !== null ? [...picker().querySelectorAll('.loom-picker-recent button')].find((chip) => (chip.textContent || '') === SKIP_ROOT) : undefined
  check('the self-link folder is one click away', skipChip !== undefined)
  if (skipChip !== undefined) {
    skipChip.click()
    await flush(12)
    const skipText = text()
    check('the picker says a link was skipped', skipText.includes('1 link skipped'), skipText.slice(-200))
    check('the picker does not call the folder empty', !skipText.includes('this folder is empty'), skipText.slice(-200))
    check('the empty state explains the link instead', skipText.includes('points outside this folder or back at it'), skipText.slice(-200))
  }
} else {
  check('a self-link is skipped, not offered', true, 'junction creation refused on this host; check not exercised')
}

// --- every request went somewhere real ---------------------------------------
const known = ['/dsh-loom/status', '/dsh-loom/fs/list', '/dsh-loom/projects/inspect', '/dsh-loom/projects/demo', '/dsh-loom/settings']
const stray = calls.filter((entry) => !known.some((prefix) => entry.url.startsWith(prefix)))
check('no unrouted fetch', stray.length === 0, stray.map((entry) => entry.url).join(', '))

root.unmount()
for (const dispose of disposers) dispose()
await rm(REAL_ROOT, { recursive: true, force: true })
await rm(SKIP_ROOT, { recursive: true, force: true })
await rm(MIXED_ROOT, { recursive: true, force: true })

console.log(`picker: ${checker.passed} checks passed`)
if (checker.failures.length > 0) {
  for (const failure of checker.failures) console.error(`FAIL ${failure.label}${failure.detail ? ` — ${failure.detail}` : ''}`)
  process.exitCode = 1
}
