// The 1.6 robustness pass: the new surfaces under hostile input.
//
// Three things are attacked here that no other suite covers together:
//
//   1. the palette, as shipped text — a token that is referenced but never
//      defined renders as nothing, and a leftover neon literal is exactly the
//      regression the 1.6 palette exists to prevent;
//   2. the picker, driven in jsdom against host replies that are malformed,
//      refused or absent, because a listing route that can answer with a
//      half-shaped object must not take the panel down with it;
//   3. the directory listing route and the index pipeline, end to end, on a
//      store of our own — concurrency, oversized bodies, wrong types, and a
//      real index that has to finish and be readable afterwards.
//
// Every section below asserts what 1.6 ships. Anything that was a KNOWN HOLE
// when this suite was written has since been closed, and the assertions were
// flipped with it: a tripwire that stays green through a fix silently guards
// the old behaviour, which is worse than no tripwire.

import { mkdtemp, mkdir, writeFile, rm, symlink, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { JSDOM } from 'jsdom'
import { createChecker, createFakeCtx, callRoute } from './harness.mjs'

const checker = createChecker()
const { check, equal } = checker

const home = await mkdtemp(join(tmpdir(), 'loom-robust-'))
process.env.DSH_HOME = home
const host = await import('../lib/index.js')

const fake = createFakeCtx()
host.apply(fake.ctx)
const route = fake.route()
check('the plugin mounts one prefix route', route !== undefined && route.kind === 'prefix')

// A warm-up GET. The fake request emits its body on the next tick, so a POST
// that arrives before the store has loaded would have its body emitted before
// readBody attaches its listeners. A real socket does not do that; the harness
// does, so every POST below is preceded by one GET.
await callRoute(route.handler, { method: 'GET', url: '/dsh-loom/health' })

const get = (url) => callRoute(route.handler, { method: 'GET', url })
const post = (url, body) => callRoute(route.handler, { method: 'POST', url, body })
const list = (query) => get(`/dsh-loom/fs/list${query}`)
const enc = encodeURIComponent

// --- 1. the palette, as shipped ---------------------------------------------

const clientText = await readFile(new URL('../lib/client.js', import.meta.url), 'utf8')

const NEON = ['22d3ee', 'a78bfa', '8b5cf6', 'f472b6', '34d399', 'fbbf24', '60a5fa', '818cf8', 'c084fc', 'e879f9', '67e8f9', '38bdf8']
const neonHits = NEON.filter((hex) => clientText.toLowerCase().includes(hex))
check('no legacy neon hex survives in the shipped bundle', neonHits.length === 0, `found ${neonHits.join(', ')}`)

// Every custom property the bundle reads must be defined by the token sheet,
// or the declaration silently does nothing. One exception is allowed and
// checked separately: a host-provided alias read with a fallback.
const defined = new Set([...clientText.matchAll(/(--[a-z0-9-]+)\s*:/gi)].map((match) => match[1].toLowerCase()))
const referenced = new Map()
for (const match of clientText.matchAll(/var\((--[a-z0-9-]+)/gi)) {
  const name = match[1].toLowerCase()
  if (!referenced.has(name)) referenced.set(name, 0)
  referenced.set(name, referenced.get(name) + 1)
}
// A name the sheet does not define is only harmless when every read of it
// carries a fallback; a bare `var(--missing)` renders as nothing at all.
const bareUndefined = []
for (const name of referenced.keys()) {
  if (defined.has(name)) continue
  const uses = [...clientText.matchAll(new RegExp(`var\\(${name}([^)]*)\\)`, 'gi'))]
  if (uses.some((use) => !use[1].includes(','))) bareUndefined.push(name)
}
equal('every custom property the bundle reads is defined or has a fallback', bareUndefined.join(', '), '')
check('the token sheet defines a real palette', defined.size >= 30, `${defined.size} tokens`)

// The host alias is read with a fallback, so an undefined name is harmless
// there and only there.
const aliasUse = clientText.match(/var\(--dsw-alias-bg-base[^)]*\)/g) || []
check('the host alias is always read with a fallback', aliasUse.length > 0 && aliasUse.every((use) => use.includes(',')), aliasUse.join(' '))

// A focus ring that is not the accent token is a second visual language.
const accentRings = (clientText.match(/outline:\s*2px solid var\(--accent-hi\)/g) || []).length
check('the accent focus ring is the shipped ring', accentRings >= 1, `${accentRings} ring(s)`)

// The picker used to paint its own focus rings in the old cyan and set a 9px
// chip. Both are fixed, so these are strict now: no cyan anywhere in the client
// and nothing below the 10px type floor.
const pickerCyan = (clientText.match(/rgba\(34,\s*211,\s*238/g) || []).length
check('no client file paints the retired cyan', pickerCyan === 0, `${pickerCyan} occurrence(s)`)
const pickerNine = (clientText.match(/font-size:\s*9px/g) || []).length
check('no client file sets type below the 10px floor', pickerNine === 0, `${pickerNine} occurrence(s)`)

// --- 2. the picker against malformed host replies ---------------------------

// The listing route can answer with a refusal, a partial object, or nothing at
// all. The panel must survive all three: a picker that throws takes the whole
// rail down with it.
const PICKER_TREE = {
  '': { path: '', name: '', parent: null, entries: [], folders: 0, files: 0, roots: [{ label: 'Home', path: '/home/demo' }], markers: [], code: 'ok', reason: 'choose a starting folder' },
  '/home/demo': { path: '/home/demo', name: 'demo', parent: '/home', entries: [{ name: 'code', path: '/home/demo/code', hidden: false }], folders: 1, files: 2, roots: [], markers: [], code: 'ok', reason: '' },
}

let reply = { kind: 'tree' }
const fakeFetch = async (url) => {
  const parsed = new URL(String(url), 'http://127.0.0.1:7788')
  const path = parsed.pathname.replace(/^\/dsh-loom/, '')
  if (path === '/fs/list') {
    const requested = parsed.searchParams.get('path') || ''
    if (reply.kind === 'reject') throw new Error('network down')
    if (reply.kind === 'malformed') {
      return { ok: true, status: 200, text: async () => JSON.stringify(reply.payload) }
    }
    const listing = PICKER_TREE[requested] || { path: '', name: '', parent: null, entries: [], folders: 0, files: 0, roots: [], markers: [], code: 'missing_path', reason: `that folder does not exist: ${requested}` }
    return { ok: true, status: 200, text: async () => JSON.stringify(listing) }
  }
  if (path === '/projects/inspect') {
    return { ok: true, status: 200, text: async () => JSON.stringify({ root: '', exists: false, isDirectory: false, indexable: false, code: 'empty_root', reason: 'type the folder you want to index' }) }
  }
  if (path === '/projects') return { ok: true, status: 200, text: async () => JSON.stringify({ projects: [] }) }
  if (path === '/status') return { ok: true, status: 200, text: async () => JSON.stringify({ home: '/tmp', version: '1.6.0', settings: {}, recovery: '' }) }
  if (path === '/settings') return { ok: true, status: 200, text: async () => JSON.stringify({ settings: {}, defaults: {} }) }
  return { ok: false, status: 404, text: async () => JSON.stringify({ error: `no route ${path}` }) }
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
module_.apply({
  get(name) {
    return name === 'slots' ? slots : undefined
  },
  effect(fn) {
    return fn()
  },
  on() {
    return () => {}
  },
})

const main = registered.find((entry) => entry.spec.name === 'main').component
const container = document.getElementById('root')
window.localStorage.setItem('loom.prefs.v1', JSON.stringify({ recentRoots: [] }))
const root = createRoot(container)
root.render(React.createElement(main))

const settle = async (rounds = 6) => {
  for (let i = 0; i < rounds; i += 1) await new Promise((resolve) => window.setTimeout(resolve, 20))
}
const button = (label) => [...container.querySelectorAll('button')].find((element) => (element.textContent || '').trim() === label)
const picker = () => container.querySelector('.loom-picker')

await settle()
check('the board renders before the picker is opened', container.querySelector('.loom') !== null)

const browse = button('Browse')
check('the add-project panel offers Browse', browse !== undefined)
if (browse !== undefined) browse.click()
await settle()
check('Browse opens the picker', picker() !== null)

// A listing whose entries are not an array: the picker must show its empty
// state, not throw on `.map`.
reply = { kind: 'malformed', payload: { path: '/home/demo', name: 'demo', parent: '/home', entries: null, folders: 0, files: 0, roots: null, markers: null, code: 'ok', reason: '' } }
const input = picker() !== null ? picker().querySelector('input') : undefined
if (input !== undefined) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
  setter.call(input, 'x')
  input.dispatchEvent(new window.Event('input', { bubbles: true }))
}
await settle(10)
check('a listing with null entries does not take the picker down', picker() !== null)
check('the picker still shows its listbox', picker() !== null && picker().querySelector('[role="listbox"]') !== null)

// A listing whose path is not a string: the breadcrumb must not be built from
// a number.
reply = { kind: 'malformed', payload: { path: 42, name: 7, parent: {}, entries: [], folders: 0, files: 0, roots: [], markers: [], code: 'ok', reason: '' } }
if (input !== undefined) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
  setter.call(input, '')
  input.dispatchEvent(new window.Event('input', { bubbles: true }))
}
await settle(10)
check('a listing with a non-string path does not take the picker down', picker() !== null)

// A refusal: the picker must name the cause and offer a way out.
reply = { kind: 'malformed', payload: { path: '', name: '', parent: null, entries: [], folders: 0, files: 0, roots: [], markers: [], code: 'store_guard', reason: 'that is Loom’s own store folder, not a project' } }
if (input !== undefined) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
  setter.call(input, 'a')
  input.dispatchEvent(new window.Event('input', { bubbles: true }))
}
await settle(10)
const alert = picker() !== null ? picker().querySelector('[role="alert"]') : null
check('a refused folder is announced as an alert', alert !== null)
check('the refusal names the cause', alert !== null && (alert.textContent || '').includes('store folder'))
check('the refusal offers a way out', picker() !== null && [...picker().querySelectorAll('button')].some((element) => /Start over|Go up/.test(element.textContent || '')))

// A dead network: store.browse catches and the picker reports it.
reply = { kind: 'reject' }
if (input !== undefined) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
  setter.call(input, 'b')
  input.dispatchEvent(new window.Event('input', { bubbles: true }))
}
await settle(10)
check('a dead network does not take the picker down', picker() !== null)
check('a dead network is reported, not swallowed', picker() !== null && picker().querySelector('[role="alert"]') !== null)

// --- 3. the listing route under hostile input -------------------------------

const tree = join(home, 'tree')
await mkdir(join(tree, 'alpha'), { recursive: true })
await mkdir(join(tree, 'beta'), { recursive: true })
await writeFile(join(tree, 'file.txt'), 'x')

let replyList = await list(`?path=${enc(tree)}`)
equal('a plain listing answers 200', replyList.status, 200)
equal('a plain listing reports ok', replyList.json.code, 'ok')
equal('a plain listing counts its folders', replyList.json.folders, 2)

// Traversal: `..` is resolved by the filesystem, so the answer must be a real
// path outside the tree or a refusal — never a listing of the tree's parent
// presented as the tree.
replyList = await list(`?path=${enc(join(tree, '..', '..', 'Windows'))}`)
check('a traversal path is refused or resolved honestly', replyList.json.code === 'missing_path' || replyList.json.path !== tree, replyList.json.code)

replyList = await list(`?path=${enc(`${tree}\u0000x`)}`)
equal('a NUL byte is refused', replyList.json.code, 'invalid_path')
replyList = await list(`?path=${enc('relative\\folder')}`)
equal('a relative path is refused', replyList.json.code, 'relative_path')
replyList = await list(`?path=${enc('C:\\' + 'a'.repeat(4100))}`)
equal('an over-long path is refused', replyList.json.code, 'path_too_long')
replyList = await list(`?path=${enc(join(tree, 'file.txt'))}`)
equal('a file is not a directory', replyList.json.code, 'not_a_directory')
replyList = await list(`?path=${enc(join(tree, 'nope'))}`)
equal('a missing folder is named', replyList.json.code, 'missing_path')

// The store guard, in every spelling that resolves to the same folder.
const store = join(home, 'dsh-loom')
await mkdir(join(store, 'projects', 'p1'), { recursive: true })
await writeFile(join(store, 'registry.json'), '{"version":1,"projects":{}}')
await writeFile(join(store, 'projects', 'p1', 'graph.json'), '{"nodes":[]}')

const guarded = [
  store,
  store.toUpperCase(),
  store.toLowerCase(),
  `${store}\\`,
  `${store}\\projects`,
  `${store}\\projects\\..`,
  `${store}\\a\\..\\..\\dsh-loom`,
  `\\\\?\\${store}`,
  `\\\\.\\${store}`,
  store.replace(/\\/g, '/'),
]
for (const candidate of guarded) {
  const answer = await list(`?path=${enc(candidate)}`)
  equal(`the store is guarded: ${candidate.slice(-24)}`, answer.json.code, 'store_guard')
}

// A UNC alias of the same folder used to be listed as an ordinary directory,
// because the guard compared resolved strings and `\\localhost\C$` never equals
// `C:\`. The guard now folds the Windows spellings onto one form, so the alias
// is refused like any other spelling of the store.
const uncStore = `\\\\localhost\\${store.replace(/^([A-Za-z]):/, '$1$')}`
const uncAnswer = await list(`?path=${enc(uncStore)}`)
check('a UNC alias of the store is refused', uncAnswer.json.code === 'store_guard', `${uncAnswer.json.code} folders=${uncAnswer.json.folders}`)
const uncInspect = await post('/dsh-loom/projects/inspect', { root: uncStore })
check('a UNC alias of the store is not offered for indexing', uncInspect.json.storeGuard === true && uncInspect.json.indexable === false, JSON.stringify({ storeGuard: uncInspect.json.storeGuard, indexable: uncInspect.json.indexable }))

// Wrong types on the inspect route: every one must answer, none may throw.
for (const body of [{ root: 123 }, { root: {} }, { root: [] }, { root: null }, { root: true }, {}, { root: 'x'.repeat(5000) }]) {
  const answer = await post('/dsh-loom/projects/inspect', body)
  equal(`inspect answers for ${JSON.stringify(body).slice(0, 20)}`, answer.status, 200)
  check(`inspect explains ${JSON.stringify(body).slice(0, 20)}`, typeof answer.json.reason === 'string' && answer.json.reason !== '')
}

// An oversized body is refused before it is parsed.
const oversized = await post('/dsh-loom/projects/inspect', { root: 'C:\\', pad: 'x'.repeat(300 * 1024) })
equal('an oversized body is refused', oversized.status, 400)
check('the refusal names the limit', /exceeds/.test(oversized.json.error), oversized.json.error)

const malformed = await callRoute(route.handler, { method: 'POST', url: '/dsh-loom/projects/inspect', body: '{not json' })
equal('a malformed body is refused', malformed.status, 400)
check('the malformed-body refusal names the cause', /invalid JSON/.test(malformed.json.error), malformed.json.error)

// Only GET may list. A write verb must not reach the filesystem.
for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']) {
  const answer = await callRoute(route.handler, { method, url: `/dsh-loom/fs/list?path=${enc(tree)}` })
  equal(`${method} on the listing route is not a route`, answer.status, 404)
}

// A cross-site page must not be able to enumerate the disk.
const crossSite = await callRoute(route.handler, { method: 'GET', url: `/dsh-loom/fs/list?path=${enc(tree)}`, headers: { 'sec-fetch-site': 'cross-site' } })
equal('a cross-site listing is refused', crossSite.status, 403)
equal('the cross-site refusal is coded', crossSite.json.code, 'cross_site_refused')

// Concurrency: forty listings at once must all answer, and answer the same.
const concurrent = await Promise.all(Array.from({ length: 40 }, () => list(`?path=${enc(tree)}`)))
check('forty concurrent listings all answer 200', concurrent.every((answer) => answer.status === 200))
check('forty concurrent listings agree', new Set(concurrent.map((answer) => answer.text)).size === 1)

// A folder with more entries than one listing holds: truncated, counted, and
// bounded in size.
const wide = join(home, 'wide')
await mkdir(wide, { recursive: true })
for (let i = 0; i < 1200; i += 1) await mkdir(join(wide, `d${String(i).padStart(4, '0')}`))
const wideAnswer = await list(`?path=${enc(wide)}`)
equal('a wide folder is truncated at the listing cap', wideAnswer.json.entries.length, 300)
equal('a wide folder reports its true total', wideAnswer.json.total, 1200)
equal('a wide folder says it truncated', wideAnswer.json.truncated, true)
check('a wide folder stays a small reply', wideAnswer.text.length < 64 * 1024, `${wideAnswer.text.length} bytes`)

// A junction that points back at its own parent. The route resolves the link
// and skips it when the target canonicalises to the folder being listed, so the
// picker never offers a row that re-lists the same directory forever. The skip
// is counted, and the count has to reach the user: a folder whose only entry is
// that link is not empty, and saying it is sends people looking for a bug.
const looped = join(home, 'looped')
await mkdir(join(looped, 'real'), { recursive: true })
let junctionMade = false
try {
  await symlink(looped, join(looped, 'self'), 'junction')
  junctionMade = true
} catch {
  junctionMade = false
}
if (junctionMade) {
  const loopAnswer = await list(`?path=${enc(looped)}`)
  check('a self-junction is skipped, not offered as a folder', loopAnswer.json.entries.every((entry) => entry.name !== 'self') && loopAnswer.json.skipped >= 1, `skipped=${loopAnswer.json.skipped}`)
  check('the folder beside the loop is still listed', loopAnswer.json.entries.some((entry) => entry.name === 'real'), JSON.stringify(loopAnswer.json.entries.map((entry) => entry.name)))
  const onlyLink = join(home, 'only-link')
  await mkdir(onlyLink, { recursive: true })
  await symlink(onlyLink, join(onlyLink, 'self'), 'junction')
  const onlyAnswer = await list(`?path=${enc(onlyLink)}`)
  equal('a folder holding only a skipped link reports no folders', onlyAnswer.json.folders, 0)
  equal('a folder holding only a skipped link counts the skip', onlyAnswer.json.skipped, 1)
  check('a folder holding only a skipped link does not claim to be empty', !String(onlyAnswer.json.reason).includes('empty'), String(onlyAnswer.json.reason))
  check('the reason names the link', String(onlyAnswer.json.reason).includes('link'), String(onlyAnswer.json.reason))
  check('the reason reads as one link, not "1 links"', !/\b1 links\b/.test(String(onlyAnswer.json.reason)), String(onlyAnswer.json.reason))
  const deep = join(looped, 'self', 'self', 'self')
  const deepAnswer = await list(`?path=${enc(deep)}`)
  equal('a self-junction stays navigable but resolves to the same folder', deepAnswer.json.path, looped)
  const tooDeep = join(looped, ...Array.from({ length: 900 }, () => 'self'))
  const tooDeepAnswer = await list(`?path=${enc(tooDeep)}`)
  equal('the path cap stops a self-junction walk', tooDeepAnswer.json.code, 'path_too_long')
}

// --- 4. a real index, end to end --------------------------------------------

// A repository big enough to exercise the walker, the extractor and the graph
// writer, small enough to finish inside a test run.
const repo = join(home, 'repo')
await mkdir(join(repo, 'src', 'deep', 'nested'), { recursive: true })
await writeFile(join(repo, 'package.json'), JSON.stringify({ name: 'fixture', version: '1.0.0' }))
for (let i = 0; i < 120; i += 1) {
  const body = [
    `import { helper${i} } from './helper${i}.js'`,
    `export function fn${i}(value) { return helper${i}(value) + ${i} }`,
    `export class Klass${i} { method() { return fn${i}(${i}) } }`,
    `export const constant${i} = ${i}`,
  ].join('\n')
  await writeFile(join(repo, 'src', `mod${String(i).padStart(3, '0')}.js`), `${body}\n`)
  await writeFile(join(repo, 'src', `helper${i}.js`), `export function helper${i}(value) { return value * ${i + 1} }\n`)
}
await writeFile(join(repo, 'src', 'deep', 'nested', 'leaf.js'), 'export function leaf() { return 1 }\n')

const started = Date.now()
const indexAnswer = await post('/dsh-loom/projects/index', { root: repo })
equal('an index request is accepted', indexAnswer.status, 202)
const projectId = indexAnswer.json.project.id
check('the index request names a project', typeof projectId === 'string' && projectId !== '')

let finished = null
for (let i = 0; i < 200; i += 1) {
  await new Promise((resolve) => setTimeout(resolve, 100))
  const projects = await get('/dsh-loom/projects')
  const found = (projects.json.projects || []).find((entry) => entry.id === projectId)
  if (found !== undefined && found.status !== 'indexing') {
    finished = found
    break
  }
}
check('the index finishes', finished !== null)
if (finished !== null) {
  equal('the index ends idle', finished.status, 'idle')
  equal('the index reports no error', finished.error, '')
  check('the index counted the files', finished.files >= 240, `${finished.files} files`)
  check('the index built nodes', finished.nodes > 0, `${finished.nodes} nodes`)
  check('the index built edges', finished.edges > 0, `${finished.edges} edges`)
  check('the index recorded a duration', finished.durationMs > 0, `${finished.durationMs} ms`)
  check('the index finished in reasonable time', Date.now() - started < 120000, `${Date.now() - started} ms`)

  const graph = await get(`/dsh-loom/projects/${projectId}/graph?limit=100`)
  equal('the finished graph is readable', graph.status, 200)
  check('the finished graph has nodes', (graph.json.nodes || []).length > 0)
  const outline = await get(`/dsh-loom/projects/${projectId}/outline?file=src/mod000.js`)
  equal('an outline of an indexed file is readable', outline.status, 200)
  check('the outline names a symbol from the file', JSON.stringify(outline.json).includes('fn0'))

  const removed = await post(`/dsh-loom/projects/${projectId}/delete`, {})
  equal('the fixture project can be removed', removed.status, 200)
}

// --- report -----------------------------------------------------------------

// The mounted board keeps the hero's animation frame alive, so without this the
// suite prints its result and then never exits — which would hang `tests/run.mjs`
// on the suite after this one.
root.unmount()
window.close()

await rm(home, { recursive: true, force: true }).catch(() => undefined)

if (checker.failures.length > 0) {
  for (const failure of checker.failures) console.error(`FAIL ${failure.label}${failure.detail ? ` — ${failure.detail}` : ''}`)
  console.error(`robustness-1.6: ${checker.failures.length} failed, ${checker.passed} passed`)
  process.exit(1)
}
console.log(`robustness-1.6: ${checker.passed} checks passed`)
