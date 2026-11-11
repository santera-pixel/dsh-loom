// GUI suite: mounts the real client bundle inside jsdom against a fake host.
//
// This is the check that the panel actually renders and reacts - the node
// suites only prove the host side. No network, no harness, no real store.

import { JSDOM } from 'jsdom'
import { readFileSync } from 'node:fs'
import { createChecker } from './harness.mjs'

const checker = createChecker()

const NOW = Date.now()
const PROJECT = {
  id: 'p1',
  name: 'demo',
  root: '/demo',
  status: 'idle',
  nodes: 12,
  edges: 20,
  files: 3,
  symbols: 9,
  languages: { javascript: 2, markdown: 1 },
  lastIndexedAt: NOW - 60_000,
  // A file whose extractor threw keeps its File node and loses its symbols;
  // the project detail has to say so instead of looking merely thin.
  extractorErrors: [{ file: 'src/deep/broken.js', error: 'Unexpected token at line 42' }],
}


const PROJECT2 = {
  id: 'p2',
  name: 'other',
  root: '/other',
  status: 'indexing',
  nodes: 40,
  edges: 60,
  files: 5,
  symbols: 30,
  languages: { javascript: 5 },
  lastIndexedAt: NOW - 120_000,
}

const GRAPH = {
  nodes: [
    { id: 'n1', label: 'Project', name: 'demo', qname: 'demo', file: '', line: 0 },
    { id: 'n2', label: 'File', name: 'a.js', qname: 'demo.src.a', file: 'src/a.js', line: 1 },
    { id: 'n3', label: 'Function', name: 'castAll', qname: 'demo.src.a.castAll', file: 'src/a.js', line: 12 },
    { id: 'n4', label: 'Function', name: 'helper', qname: 'demo.src.b.helper', file: 'src/b.js', line: 6 },
  ],
  edges: [
    { id: 'e1', type: 'CONTAINS_FILE', from: 'n1', to: 'n2', line: 0 },
    { id: 'e2', type: 'DEFINES', from: 'n2', to: 'n3', line: 12 },
    { id: 'e3', type: 'CALLS', from: 'n3', to: 'n4', line: 14 },
  ],
  truncated: false,
}

const ROUTES = {
  '/dsh-loom/status': {
    version: '0.1.0',
    home: '/tmp/loom-home',
    projects: [PROJECT, PROJECT2],
    settings: { excludes: ['node_modules'], maxFiles: 20000, maxNodes: 400000, maxFileSizeKb: 1024, includeHidden: false, indexTests: true, autoIndex: false },
    runs: [],
  },
  '/dsh-loom/projects/p1': {
    project: PROJECT,
    run: { id: 'r1', phase: 'done', filesDone: 3, filesTotal: 3, symbols: 9, nodes: 12, edges: 20 },
    stats: { nodes: 12, edges: 20, symbols: 9, files: 3, byLabel: { Function: 2, File: 2, Project: 1 }, byType: { CALLS: 1, DEFINES: 2 }, topFiles: [{ file: 'src/a.js', count: 4 }] },
    schema: {
      version: 1,
      labels: ['File', 'Function', 'Project'],
      edgeTypes: ['CALLS', 'DEFINES', 'CONTAINS_FILE'],
      properties: { node: ['name', 'file', 'line'], edge: ['type', 'line'] },
      qualifiedName: '<project>.<path>.<name>',
    },
  },
  '/dsh-loom/projects/inspect': {
    root: 'D:\\work\\demo',
    exists: true,
    isDirectory: true,
    indexable: true,
    code: 'ok',
    fileCount: 42,
    directories: 7,
    totalBytes: 102400,
    languages: [{ language: 'javascript', label: 'JavaScript', files: 40, bytes: 9000 }],
    sample: ['src/a.js'],
    warnings: ['1 symlink(s) will be skipped: Loom never follows them, so linked code is not indexed'],
  },
  '/dsh-loom/projects/p2': {
    __delay: 45,
    project: PROJECT2,
    run: { id: 'r2', phase: 'indexing', filesDone: 3, filesTotal: 9, symbols: 30, nodes: 40, edges: 60 },
    stats: { nodes: 40, edges: 60, symbols: 30, files: 5, byLabel: { Function: 3, File: 2 }, byType: { CALLS: 4 }, topFiles: [{ file: 'src/x.js', count: 9 }] },
    schema: { version: 1, labels: ['Function'], edgeTypes: ['CALLS'], properties: { node: ['name'], edge: ['type'] }, qualifiedName: '<project>.<path>.<name>' },
  },
  '/dsh-loom/projects/p2/graph': { __delay: 30, nodes: [], edges: [], truncated: false },
  '/dsh-loom/projects/p1/graph': GRAPH,
  '/dsh-loom/projects/p1/search': {
    __delay: 45,
    query: 'cast',
    total: 1,
    results: [{ id: 'n3', label: 'Function', name: 'castAll', qname: 'demo.src.a.castAll', file: 'src/a.js', line: 12, score: 20, why: 'name exact' }],
  },
  '/dsh-loom/projects/p1/snippet': {
    snippet: { file: 'src/a.js', startLine: 10, endLine: 16, text: 'export function castAll(list) {\n  return list.map((spell) => helper(spell))\n}' },
  },
  '/dsh-loom/projects/p1/outline': {
    file: 'src/a.js',
    symbols: [
      { id: 'n3', label: 'Function', name: 'castAll', line: 12 },
      { id: 'n5', label: 'Class', name: 'Wizard', line: 2 },
    ],
  },
  '/dsh-loom/projects/p1/architecture': {
    languages: [{ language: 'javascript', files: 2, percent: 66.7 }, { language: 'markdown', files: 1, percent: 33.3 }],
    packages: [{ name: 'src', files: 2 }, { name: 'docs', files: 1 }],
    routes: [{ qname: 'demo.src.a.GET', name: 'GET /api/x', file: 'src/a.js', line: 4, props: { method: 'GET' } }],
    hotspots: [{ qname: 'demo.src.b.helper', name: 'helper', label: 'Function', file: 'src/b.js', line: 6, callers: 9 }],
    clusters: [{ size: 2, files: ['src/a.js'], fileCount: 1, members: ['demo.src.a.castAll', 'demo.src.b.helper'], label: 'castAll â†” helper' }],
    entryPoints: [{ qname: 'demo.src.a.castAll', name: 'castAll' }],
    counts: { nodes: 12, edges: 20, symbols: 9, files: 3, labels: 3, edgesByType: { CALLS: 1 } },
  },
  '/dsh-loom/projects/p1/adr': {
    adr: {
      projectId: 'p1',
      sections: { title: 'Loom', status: 'accepted', context: 'need memory', decision: 'build it', consequences: 'none', alternatives: 'MCP' },
      history: [{ at: NOW - 5000, sections: ['decision'], note: 'initial' }],
    },
  },
  '/dsh-loom/projects/p1/cypher': {
    columns: ['n.qname', 'n.label'],
    rows: [['demo.src.a.castAll', 'Function']],
    rowCount: 1,
    matched: 1,
    truncated: false,
    took: 3,
  },
  '/dsh-loom/projects/p1/trace': {
    from: { qname: 'demo.src.a.castAll' },
    to: { qname: 'demo.src.b.helper' },
    depth: 6,
    direction: 'out',
    truncated: false,
    paths: [{ nodes: [GRAPH.nodes[2], GRAPH.nodes[3]], edges: [{ type: 'CALLS' }] }],
  },
}

const CALLS = []
globalThis.fetch = async (url, options) => {
  const parsed = new URL(String(url), 'http://127.0.0.1:0')
  const key = parsed.pathname
  CALLS.push({ key, method: (options && options.method) || 'GET', body: options && options.body })
  const payload = ROUTES[key]
  const respond = (status, value) => ({
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(value),
    json: async () => value,
  })
  if (payload === undefined) return respond(404, { error: `no fake route ${key}`, code: 'not_found' })
  if (typeof payload.__delay === 'number') await new Promise((resolve) => setTimeout(resolve, payload.__delay))
  if (typeof payload.__status === 'number') return respond(payload.__status, payload)
  return respond(200, payload)
}

const dom = new JSDOM('<!doctype html><html><head></head><body><div id="root"></div></body></html>', { pretendToBeVisual: true, url: 'http://127.0.0.1:0/' })
const { window } = dom
globalThis.window = window
globalThis.document = window.document
try {
  Object.defineProperty(globalThis, 'navigator', { value: window.navigator, configurable: true })
} catch {
  // Node 22+ exposes navigator as a getter; the panel does not read it.
}
window.fetch = globalThis.fetch

// jsdom has no canvas backend, so the panel's 2D context is a recorder: every
// arc it is asked to paint is a node on screen, which lets this suite click a
// real node instead of guessing at coordinates. Theme tokens are declared on
// the root element because the canvas reads them from computed style.
const THEME = {
  '--dsw-alias-bg-base': '#0d1117',
  '--dsw-alias-bg-layer-1': '#161b22',
  '--dsw-alias-bg-layer-2': '#1c2128',
  '--dsw-alias-bg-overlay': '#21262d',
  '--dsw-alias-border-l1': '#30363d',
  '--dsw-alias-border-l2': '#3d444d',
  '--dsw-alias-brand-primary': '#2f81f7',
  '--dsw-alias-label-primary': '#e6edf3',
  '--dsw-alias-label-secondary': '#8b949e',
  '--dsw-alias-state-error-primary': '#f85149',
  '--dsw-alias-state-idle-primary': '#8b949e',
  '--dsw-alias-state-success-primary': '#3fb950',
  '--dsw-alias-state-warn-primary': '#d29922',
}
for (const [name, value] of Object.entries(THEME)) window.document.documentElement.style.setProperty(name, value)

const canvasOps = { arcs: [], texts: [], paths: 0 }
const fakeContext = {
  setTransform() {},
  clearRect() {},
  beginPath() { canvasOps.paths += 1 },
  moveTo() {},
  lineTo() {},
  stroke() {},
  fill() {},
  arc(x, y, radius) { canvasOps.arcs.push({ x, y, radius }) },
  fillText(value, x, y) { canvasOps.texts.push({ value, x, y }) },
}
window.HTMLCanvasElement.prototype.getContext = function getContext(type) {
  return type === '2d' ? fakeContext : null
}

const React = (await import('react')).default
const ReactDOMClient = await import('react-dom/client')

// The bundle expects the harness module loader and a `require('react')` shim.
let factory = null
window.__ModuleLoader__ = { load({ id, factory: received }) { checker.equal('bundle id', id, 'dsh-loom'); factory = received } }
const requireShim = (name) => {
  if (name === 'react') return React
  throw new Error(`unexpected require(${name}) in the client bundle`)
}
const source = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8')
new Function('window', 'document', 'require', source)(window, window.document, requireShim)
checker.check('bundle called the module loader', factory !== null)

const module = factory(requireShim)
checker.check('client exports inject + apply', module.inject.includes('slots') && typeof module.apply === 'function')

const registrations = []
const slots = {
  // The real slot service returns a disposer from \`inject\` that also releases
  // whatever the callback registered, so the fixture chains them the same way.
  inject(name, callback) {
    const inner = callback()
    let released = false
    return () => {
      if (released) return
      released = true
      if (typeof inner === 'function') inner()
    }
  },
  register(spec, component) {
    const entry = { ...spec, component }
    let live = true
    registrations.push(entry)
    return () => { entry.disposed = true; live = false }
  },
}
const disposers = []
const ctx = { get: (name) => (name === 'slots' ? slots : undefined), effect: (factoryFn) => { const value = factoryFn(); disposers.push(() => { if (typeof value === 'function') value() }) } }
module.apply(ctx)

const main = registrations.find((entry) => entry.name === 'main')
const sidebar = registrations.find((entry) => entry.name === 'sidebar.panellist')
checker.check('registers the main panel', main !== undefined && main.key === 'dsh-loom')
checker.check('registers a sidebar entry', sidebar !== undefined && sidebar.id === 'dsh-loom' && sidebar.label() === 'Loom')

const container = window.document.getElementById('root')
const root = ReactDOMClient.createRoot(container)
const flush = async (times = 6) => {
  for (let index = 0; index < times; index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 12))
  }
}

const text = () => container.textContent || ''
function byText(selector, needle) {
  return Array.from(container.querySelectorAll(selector)).find((element) => (element.textContent || '').includes(needle))
}
function clickTab(label) {
  const tab = byText('button[role="tab"]', label)
  checker.check(`tab "${label}" exists`, tab !== undefined)
  if (tab) tab.click()
}
function byButton(label) {
  return Array.from(container.querySelectorAll('button.dsh-loom-btn')).find((element) => (element.textContent || '').includes(label))
}
function typeInto(input, value) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
  setter.call(input, value)
  input.dispatchEvent(new window.Event('input', { bubbles: true }))
}

try {
  root.render(React.createElement(main.component))
  await flush(8)

  checker.check('header renders the product name', text().includes('Loom'))
  checker.check('overview lists the indexed project', text().includes('demo'))
  checker.check('overview shows node totals', text().includes('12'))
checker.check('overview renders per-file counts from stats.topFiles', text().includes('4 nodes'))
checker.check('overview names files whose extractor threw', text().includes('could not be parsed') && text().includes('src/deep/broken.js'))

// Index form: preview before commit, refusal keeps it open, Cancel never submits.
{
  const opener = byButton('Index repository')
  if (opener) opener.click()
  await flush(6)
  const rootInput = container.querySelector('input[placeholder^="D:"]')
  checker.check('the index form opens', rootInput !== null)
  if (rootInput) {
    const setValue = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
    setValue.call(rootInput, 'D:\\work\\demo')
    rootInput.dispatchEvent(new window.Event('input', { bubbles: true }))
    await new Promise((resolve) => setTimeout(resolve, 420))
    await flush(6)
    checker.check('the folder preview counts what would be indexed', text().includes('42 files'), (container.textContent || '').slice(0, 200))
    checker.check('the folder preview names the languages', text().includes('JavaScript 40'))
    checker.check('the folder preview says what would be skipped', text().includes('symlink'))
    const cancel = byButton('Cancel')
    checker.check('the index form can be cancelled', cancel !== undefined)
    if (cancel) cancel.click()
    await flush(6)
    checker.check('cancel closes the form instead of submitting it', container.querySelector('input[placeholder^="D:"]') === null)
  }

  // A refusal from the host must leave the form open with the reason inline,
  // instead of closing as if the index had started.
  const reopen = byButton('Index repository')
  if (reopen) reopen.click()
  await flush(6)
  const failingInput = container.querySelector('input[placeholder^="D:"]')
  checker.check('the index form reopens after a cancel', failingInput !== null)
  if (failingInput) {
    const setValue = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
    setValue.call(failingInput, 'D:\\work\\missing')
    failingInput.dispatchEvent(new window.Event('input', { bubbles: true }))
    await new Promise((resolve) => setTimeout(resolve, 420))
    await flush(6)
    // No success route exists for this path; the failure test installs one and
    // puts back a benign success payload so the "no unrouted fetch" invariant
    // still describes the fake host truthfully.
    const originalIndexRoute = ROUTES['/dsh-loom/projects/index'] ?? { project: { id: 'demo', root: 'D:\\work\\demo', name: 'demo' } }
    ROUTES['/dsh-loom/projects/index'] = {
      __status: 400,
      error: 'path does not exist: D:\\work\\missing; check the folder name, or pick one with the folder preview',
      code: 'missing_root',
      root: 'D:\\work\\missing',
    }
    const submit = byButton('Index repository')
    checker.check('the open form offers its submit button', submit !== undefined)
    if (submit) submit.click()
    await flush(10)
    checker.check('a refused index keeps the form open', container.querySelector('input[placeholder^="D:"]') !== null)
    checker.check('a refused index explains itself inline', text().includes('check the folder name'), (container.textContent || '').slice(0, 260))
    checker.check('the field is marked invalid', container.querySelector('.dsh-loom-field-error') !== null)
    ROUTES['/dsh-loom/projects/index'] = originalIndexRoute
  }
}

  clickTab('Search')
  await flush()
  const searchInput = container.querySelector('input[placeholder^="Search symbols"]')
  checker.check('search input is present', searchInput !== null)
  if (searchInput) {
    typeInto(searchInput, 'cast')
    byButton('Search').click()
    await flush(8)
    checker.check('search results render', text().includes('castAll'))
    const row = byText('.dsh-loom-list-row', 'castAll')
    if (row) row.click()
    await flush(8)
    checker.check('selecting a hit reads its source', text().includes('export function castAll'))
  }

  clickTab('Outline')
  await flush()
  const outlineInput = container.querySelector('input[placeholder="src/client/10-store.js"]')
  checker.check('outline input is present', outlineInput !== null)
  if (outlineInput) {
    typeInto(outlineInput, 'src/a.js')
    byButton('Outline').click()
    await flush(8)
    checker.check('outline lists symbols', text().includes('Wizard'))
  }

  clickTab('Trace')
  await flush()
  const traceInputs = Array.from(container.querySelectorAll('input[placeholder^="From"]'))
  checker.check('trace form is present', traceInputs.length === 1)
  if (traceInputs.length === 1) {
    typeInto(traceInputs[0], 'demo.src.a.castAll')
    typeInto(container.querySelector('input[placeholder="To"]'), 'demo.src.b.helper')
    byButton('Trace').click()
    await flush(8)
    checker.check('trace renders a path', text().includes('demo.src.b.helper'))
  }

  clickTab('Architecture')
  await flush(8)
  checker.check('architecture lists languages', text().includes('javascript'))
  checker.check('architecture lists hotspots', text().includes('helper'))
  checker.check('architecture lists clusters', text().includes('castAll'))

  const arcsBeforeGraph = canvasOps.arcs.length
  clickTab('Graph')
  await flush(8)
  const canvas = container.querySelector('canvas.dsh-loom-graph-canvas')
  checker.check('graph draws a canvas', canvas !== null)
  checker.check('graph paints one arc per node', canvasOps.arcs.length - arcsBeforeGraph >= 4, `${canvasOps.arcs.length - arcsBeforeGraph} arcs`)
  checker.check('graph paints edges', canvasOps.paths >= 3, `${canvasOps.paths} paths`)
  const fittedZoom = canvas === null ? NaN : Number(canvas.dataset.zoom)
  checker.check('graph camera is fitted on load', Number.isFinite(fittedZoom) && fittedZoom > 0, String(canvas && canvas.dataset.zoom))
  checker.check('graph starts in the flat view', canvas.dataset.view === 'flat', String(canvas.dataset.view))
  checker.check('graph renders on Canvas2D regardless of WebGL2 support', canvas.dataset.renderer === 'canvas2d', String(canvas.dataset.renderer))
  checker.check('the WebGL2 probe refuses a non-GL context', canvas.dataset.webgl2 === 'no', String(canvas.dataset.webgl2))

  if (canvas) {
    canvas.dispatchEvent(new window.WheelEvent('wheel', { deltaY: -400, clientX: 300, clientY: 200, bubbles: true, cancelable: true }))
    await flush(8)
    const zoomedIn = Number(canvas.dataset.zoom)
    checker.check('wheel zooms towards the cursor', zoomedIn > fittedZoom, `${fittedZoom} -> ${zoomedIn}`)
    checker.check('zoom percentage is shown', text().includes(`${Math.round(zoomedIn * 100)}%`))

    const offsetBefore = canvas.dataset.offset
    canvas.dispatchEvent(new window.MouseEvent('mousedown', { clientX: 100, clientY: 100, button: 0, bubbles: true }))
    canvas.dispatchEvent(new window.MouseEvent('mousemove', { clientX: 170, clientY: 140, bubbles: true }))
    canvas.dispatchEvent(new window.MouseEvent('mouseup', { clientX: 170, clientY: 140, button: 0, bubbles: true }))
    await flush(8)
    checker.check('drag pans the camera', canvas.dataset.offset !== offsetBefore, `${offsetBefore} -> ${canvas.dataset.offset}`)

    const offsetBeforeKeys = canvas.dataset.offset
    canvas.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    await flush(8)
    checker.check('arrow keys pan the camera', canvas.dataset.offset !== offsetBeforeKeys, `${offsetBeforeKeys} -> ${canvas.dataset.offset}`)
    const zoomBeforeKeys = Number(canvas.dataset.zoom)
    canvas.dispatchEvent(new window.KeyboardEvent('keydown', { key: '+', bubbles: true }))
    await flush(8)
    checker.check('the plus key zooms in', Number(canvas.dataset.zoom) > zoomBeforeKeys, `${zoomBeforeKeys} -> ${canvas.dataset.zoom}`)
    canvas.dispatchEvent(new window.KeyboardEvent('keydown', { key: '0', bubbles: true }))
    await flush(8)
    checker.check('the zero key resets the view', canvas.dataset.offset !== offsetBeforeKeys)

    const three = Array.from(container.querySelectorAll('button.dsh-loom-graph-tool')).find((element) => (element.textContent || '') === '3D')
    checker.check('graph offers the oblique view', three !== undefined)
    if (three) {
      three.click()
      await flush(8)
      checker.check('3D switches to the orbit camera', canvas.dataset.view === 'orbit', String(canvas.dataset.view))
      checker.check('orbit starts tilted', canvas.dataset.orbit !== '0.00,0.00', String(canvas.dataset.orbit))
      const flat = Array.from(container.querySelectorAll('button.dsh-loom-graph-tool')).find((element) => (element.textContent || '') === '2D')
      checker.check('the oblique view can return to 2D', flat !== undefined)
      if (flat) flat.click()
      await flush(8)
      checker.check('2D restores the flat camera', canvas.dataset.view === 'flat' && canvas.dataset.orbit === '0.00,0.00', `${canvas.dataset.view} ${canvas.dataset.orbit}`)
      // Orbit again, then use Top: it must land on the flat painter, not on a
      // top-down orbit frame, or "Top" and the 2D tab would disagree.
      const orbitAgain = Array.from(container.querySelectorAll('button.dsh-loom-graph-tool')).find((element) => (element.textContent || '') === '3D')
      if (orbitAgain) orbitAgain.click()
      await flush(8)
      const top = Array.from(container.querySelectorAll('button.dsh-loom-graph-tool')).find((element) => (element.textContent || '') === 'Top')
      checker.check('the oblique view offers Top', top !== undefined)
      if (top) top.click()
      await flush(8)
      checker.check('Top returns to the flat painter', canvas.dataset.view === 'flat' && canvas.dataset.orbit === '0.00,0.00', `${canvas.dataset.view} ${canvas.dataset.orbit}`)
      const graphHandle = container.querySelector('.dsh-loom-split-handle')
      checker.check('the graph inspector rail is resizable', graphHandle !== null)
    }

    // Refit so every node is inside the viewport, then take the most recent
    // frame: nodes are painted in graph order, so index 2 is `castAll`.
    const fitButton = Array.from(container.querySelectorAll('button.dsh-loom-graph-tool')).find((element) => (element.textContent || '') === 'Fit')
    checker.check('graph has a fit control', fitButton !== undefined)
    if (fitButton) fitButton.click()
    await flush(8)
    const lastFrame = canvasOps.arcs.slice(-4)
    checker.check('a fitted frame paints every node', lastFrame.length === 4, `${lastFrame.length} nodes`)
    const target = lastFrame[2]
    checker.check('a painted node can be hit-tested', target !== undefined)
    if (target) {
      canvas.dispatchEvent(new window.MouseEvent('mousedown', { clientX: target.x, clientY: target.y, button: 0, bubbles: true }))
      canvas.dispatchEvent(new window.MouseEvent('mouseup', { clientX: target.x, clientY: target.y, button: 0, bubbles: true }))
      await flush(8)
      checker.check('clicking a node inspects it', text().includes('castAll'), (container.textContent || '').slice(0, 200))
    }
  }

  // No 2D context: the tab must still show the shape, as a static SVG.
  const originalGetContext = window.HTMLCanvasElement.prototype.getContext
  window.HTMLCanvasElement.prototype.getContext = () => null
  clickTab('Overview')
  await flush(4)
  clickTab('Graph')
  await flush(8)
  checker.check('the graph falls back to a static SVG without a 2D context', container.querySelector('svg.dsh-loom-svg') !== null)
  window.HTMLCanvasElement.prototype.getContext = originalGetContext

  clickTab('Schema')
  await flush(8)
  checker.check('schema shows label counts', text().includes('Function'))
  checker.check('schema shows edge types', text().includes('CALLS'))
  const runButton = byButton('Run')
  if (runButton) {
    runButton.click()
    await flush(8)
    checker.check('cypher console renders a row', text().includes('demo.src.a.castAll'))
  }

  clickTab('ADR')
  await flush(8)
  const adrInput = container.querySelectorAll('.dsh-loom-field input')[0]
  checker.check('adr renders the saved title', adrInput !== undefined && adrInput !== null && adrInput.value === 'Loom', adrInput ? adrInput.value : 'missing')
  checker.check('adr shows history', text().includes('decision'))

  clickTab('Settings')
  await flush(8)
  checker.check('settings renders the excludes field', text().includes('node_modules'))
  checker.check('settings renders the max files field', text().includes('Max files'))

  // ---- Shell: identity, switcher, palette, shortcuts, skeletons, rail ----
  clickTab('Overview')
  await flush(10)
  const identityName = container.querySelector('.dsh-loom-identity-name')
  checker.check('the header identifies the loaded project', identityName !== null && identityName.textContent === 'demo', identityName ? identityName.textContent : 'missing')
  const identityMeta = container.querySelector('.dsh-loom-identity-meta')
  checker.check('the header shows node, edge, and freshness meta', identityMeta !== null && /nodes/.test(identityMeta.textContent) && /edges/.test(identityMeta.textContent) && /indexed/.test(identityMeta.textContent), identityMeta ? identityMeta.textContent : 'missing')

  const identityRoot = container.querySelector('.dsh-loom-identity-root')
  checker.check('the header shows the project root', identityRoot !== null && identityRoot.textContent.includes('demo'), identityRoot ? identityRoot.textContent : 'missing')

  const switcher = container.querySelector('.dsh-loom-switcher-button')
  checker.check('the switcher shows the current project name', switcher !== null && switcher.textContent.includes('demo'), switcher ? switcher.textContent : 'missing')
  if (switcher !== null) {
    switcher.click()
    await flush(4)
    const options = Array.from(container.querySelectorAll('.dsh-loom-switcher-item'))
    checker.check('the switcher lists every project', options.length === 2, String(options.length))
    const other = options.find((item) => item.textContent.includes('other'))
    checker.check('the switcher offers the other project', other !== undefined)
    if (other !== undefined) {
      other.click()
      await flush(2)
      checker.check('switching projects shows skeletons while the detail loads', container.querySelectorAll('.dsh-loom-skeleton-line').length > 0, String(container.querySelectorAll('.dsh-loom-skeleton-line').length))
      await flush(12)
      const switched = container.querySelector('.dsh-loom-identity-name')
      checker.check('the switcher switches the selected project', CALLS.some((call) => call.key === '/dsh-loom/projects/p2') && switched !== null && switched.textContent === 'other', switched ? switched.textContent : 'missing')
      const runbar = container.querySelector('.dsh-loom-runbar')
      checker.check('an in-flight run shows progress in the header', runbar !== null && /Indexing/.test(runbar.getAttribute('aria-label') || ''), runbar ? runbar.getAttribute('aria-label') : 'missing')
      const backButton = container.querySelector('.dsh-loom-switcher-button')
      if (backButton !== null) {
        backButton.click()
        await flush(4)
        const home = Array.from(container.querySelectorAll('.dsh-loom-switcher-item')).find((item) => item.textContent.includes('demo'))
        if (home !== undefined) {
          home.click()
          await flush(12)
        }
        const restored = container.querySelector('.dsh-loom-identity-name')
        checker.check('the switcher can switch back to the first project', restored !== null && restored.textContent === 'demo', (restored ? restored.textContent : 'missing') + ' menu=' + String(container.querySelectorAll('.dsh-loom-switcher-item').length))
      }
    }
  }

  const commands = byButton('Commands')
  checker.check('the header offers the command palette', commands !== null)
  if (commands !== null) {
    commands.click()
    await flush(6)
    checker.check('the palette opens from the header', container.querySelector('.dsh-loom-palette') !== null)
    const paletteInput = container.querySelector('.dsh-loom-palette-input')
    checker.check('the palette focuses its input', paletteInput !== null && document.activeElement === paletteInput, document.activeElement ? String(document.activeElement.className) : 'none')
    if (paletteInput !== null) {
      typeInto(paletteInput, 'archit')
      await flush(4)
      const filtered = Array.from(container.querySelectorAll('.dsh-loom-palette-item'))
      checker.check('the palette filters as you type', filtered.length >= 1 && filtered[0].textContent.includes('Architecture'), JSON.stringify(filtered.map((item) => item.textContent)))
      paletteInput.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
      paletteInput.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }))
      paletteInput.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      await flush(10)
      const chosen = container.querySelector('button[role="tab"][aria-selected="true"]')
      checker.check('Enter runs the highlighted command', chosen !== null && chosen.textContent.includes('Architecture'), chosen ? chosen.textContent : 'none')
      checker.check('the palette closes after a command runs', container.querySelector('.dsh-loom-palette') === null)
    }
  }

  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }))
  await flush(6)
  checker.check('Ctrl+K opens the palette', container.querySelector('.dsh-loom-palette') !== null)
  const escapeInput = container.querySelector('.dsh-loom-palette-input')
  if (escapeInput !== null) escapeInput.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  await flush(6)
  checker.check('Escape closes the palette', container.querySelector('.dsh-loom-palette') === null)
  checker.check('Escape restores focus to the control that opened it', document.activeElement === commands, document.activeElement ? String(document.activeElement.className) : 'none')

  document.body.dispatchEvent(new window.KeyboardEvent('keydown', { key: '4', bubbles: true }))
  await flush(8)
  let activeTab = container.querySelector('button[role="tab"][aria-selected="true"]')
  checker.check('digit 4 switches to the fourth tab', activeTab !== null && activeTab.textContent.includes('Trace'), activeTab ? activeTab.textContent : 'none')
  const guardInput = container.querySelector('.dsh-loom-field input')
  if (guardInput !== null) {
    guardInput.dispatchEvent(new window.KeyboardEvent('keydown', { key: '2', bubbles: true }))
    await flush(4)
    activeTab = container.querySelector('button[role="tab"][aria-selected="true"]')
    checker.check('typing a digit in a field does not switch tabs', activeTab !== null && activeTab.textContent.includes('Trace'), activeTab ? activeTab.textContent : 'none')
  }

  clickTab('Search')
  await flush(10)
  const handle = container.querySelector('.dsh-loom-split-handle')
  checker.check('the inspect rail has a resize handle', handle !== null)
  if (handle !== null) {
    const startWidth = Number(handle.getAttribute('aria-valuenow'))
    handle.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, clientX: 1000 }))
    window.dispatchEvent(new window.MouseEvent('mousemove', { bubbles: true, clientX: 940 }))
    window.dispatchEvent(new window.MouseEvent('mouseup', { bubbles: true }))
    await flush(6)
    const wide = Number(handle.getAttribute('aria-valuenow'))
    checker.check('dragging the handle widens the rail', wide > startWidth, String(startWidth) + ' -> ' + String(wide))
    checker.check('the rail width persists for the session', window.sessionStorage.getItem('loom.rail.width') === String(wide), window.sessionStorage.getItem('loom.rail.width'))
    handle.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
    await flush(6)
    const narrower = Number(handle.getAttribute('aria-valuenow'))
    checker.check('ArrowLeft narrows the rail from the keyboard', narrower < wide, String(wide) + ' -> ' + String(narrower))
  }

  const lateSearchInput = container.querySelector('input[placeholder^="Search symbols"]')
  if (lateSearchInput !== null) {
    typeInto(lateSearchInput, 'cast')
    const lateRunSearch = byButton('Search')
    if (lateRunSearch !== null) lateRunSearch.click()
    await flush(1)
    checker.check('the results list shows skeletons while it loads', container.querySelectorAll('.dsh-loom-skeleton-line').length > 0, String(container.querySelectorAll('.dsh-loom-skeleton-line').length))
    await flush(12)
  }

  checker.check('no fetch went to an unrouted path', CALLS.every((call) => ROUTES[call.key] !== undefined), JSON.stringify(CALLS.filter((call) => ROUTES[call.key] === undefined)))
  checker.check('fetch stayed on the plugin prefix', CALLS.every((call) => call.key.startsWith('/dsh-loom/')), JSON.stringify(CALLS.map((call) => call.key)))
} finally {
  await flush(2)
}

// Unmount: the plugin registers its teardown through `ctx.effect`, which is how
// the host disposes a plugin. Every slot entry must be released.
for (const dispose of disposers.splice(0)) dispose()
checker.check(
  'unmount releases the panel and the sidebar entry',
  registrations.length >= 2 && registrations.every((entry) => entry.disposed === true),
  registrations.map((entry) => `${entry.name}:${entry.disposed === true}`).join(','),
)

if (checker.failures.length > 0) {
  console.error('gui: failures:')
  for (const failure of checker.failures) console.error(' - ' + JSON.stringify(failure))
  console.error('gui: rendered text: ' + JSON.stringify((container.textContent || '').slice(0, 400)))
  process.exit(1)
}
console.log(`gui: ${checker.passed} checks passed`)

