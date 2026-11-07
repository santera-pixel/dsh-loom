// Measure the graph pipeline at scale, with real numbers instead of claims.
//
//   node scripts/bench-graph.mjs synth [nodes] [edges]     # synthetic slice
//   node scripts/bench-graph.mjs graph <graph.json>        # a real stored graph
//   node scripts/bench-graph.mjs repo <path> [limit]       # index a real repo first
//
// Two measurements:
//   1. layout + projection in Node, using src/client/58-graph-math.js itself.
//   2. per-frame canvas cost in headless Chromium, with the same call sequence
//      drawGraph uses (one path per edge, one arc per node, one label per hub)
//      and a getImageData flush so rasterisation is included, not queued.
//
// Nothing is written into the repository; the bench page lands in a temp dir.

import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { callRoute, createFakeCtx, waitFor } from '../tests/harness.mjs'

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const mathSource = readFileSync(join(root, 'src/client/58-graph-math.js'), 'utf8')
const math = new Function(`${mathSource}
return { layoutGraph, fitCamera, projectGraph, graphView, graphRadius, visibleLabels }
`)()

const mode = process.argv[2] ?? 'synth'

function synthetic(count, edgeCount) {
  const nodes = []
  const edges = []
  for (let index = 0; index < count; index += 1) {
    nodes.push({ id: `n${index}`, label: index % 7 === 0 ? 'File' : 'Function', name: `fn${index}`, qname: `sync.fn${index}` })
  }
  for (let index = 0; index < edgeCount; index += 1) {
    edges.push({ id: `e${index}`, from: `n${index % count}`, to: `n${(index * 37 + 11) % count}` })
  }
  return { nodes, edges }
}

function realGraph(path) {
  const parsed = JSON.parse(readFileSync(path, 'utf8'))
  const graph = parsed.graph ?? parsed
  return { nodes: graph.nodes ?? [], edges: graph.edges ?? [] }
}

// Index a repository through the real host into a throwaway home, then read
// the stored graph straight back. Used for the 26k-node UEV measurement.
async function indexRepository(repoPath, limit) {
  const home = mkdtempSync(join(tmpdir(), 'loom-bench-home-'))
  process.env.DSH_HOME = home
  process.env.DSH_LOOM_VERSION = 'bench'
  const fake = createFakeCtx()
  const host = await import(pathToFileURL(join(root, 'lib/index.js')).href)
  host.apply(fake.ctx)
  const route = fake.route()
  const get = async (url) => (await callRoute(route.handler, { method: 'GET', url })).json
  const post = async (url, body) => (await callRoute(route.handler, { method: 'POST', url, body })).json
  await get('/dsh-loom/health')
  const startedAt = Date.now()
  const accepted = await post('/dsh-loom/projects/index', { root: resolve(repoPath) })
  const projectId = accepted.project.id
  const done = await waitFor(async () => {
    const state = await get(`/dsh-loom/projects/${projectId}`)
    return state.run !== null && state.run.phase === 'done' ? state : undefined
  }, { timeoutMs: 20 * 60 * 1000, intervalMs: 250 })
  console.log(`bench: indexed ${repoPath} -> ${done.project.files} files, ${done.project.nodes} nodes, ${done.project.edges} edges in ${Date.now() - startedAt} ms`)
  const slice = await get(`/dsh-loom/projects/${projectId}/graph?limit=${limit}`)
  rmSync(home, { recursive: true, force: true })
  return { nodes: slice.nodes, edges: slice.edges }
}

const graph = mode === 'repo'
  ? await indexRepository(process.argv[3], Number(process.argv[4] ?? 40000))
  : mode === 'graph'
    ? realGraph(process.argv[3])
    : synthetic(Number(process.argv[3] ?? 6000), Number(process.argv[4] ?? 12000))

console.log(`bench: ${graph.nodes.length} nodes, ${graph.edges.length} edges (${mode})`)
const layoutStarted = process.hrtime.bigint()
const positions = math.layoutGraph(graph.nodes, graph.edges)
const layoutMs = Number(process.hrtime.bigint() - layoutStarted) / 1e6
console.log(`bench: layout ${layoutMs.toFixed(0)} ms`)

const camera = math.fitCamera(positions, 1200, 600)
const projectStarted = process.hrtime.bigint()
const projected = math.projectGraph(positions, math.graphView(camera, -0.52, 1.02), 1200, 600)
const projectMs = Number(process.hrtime.bigint() - projectStarted) / 1e6
console.log(`bench: 2.5D projection ${projectMs.toFixed(1)} ms for ${projected.size} nodes`)

// Labels: the flat renderer draws hubs only below 1.15x, then every node above.
const labelStarted = process.hrtime.bigint()
const labels = math.visibleLabels(graph.nodes, positions, camera, 1200, 600, {})
const labelMs = Number(process.hrtime.bigint() - labelStarted) / 1e6
console.log(`bench: label de-duplication ${labelMs.toFixed(1)} ms -> ${labels.length} labels`)

// ------------------------------------------------------------ browser pass ---

function findChrome() {
  if (process.env.LOOM_CHROME !== undefined && existsSync(process.env.LOOM_CHROME)) return process.env.LOOM_CHROME
  const cache = join(homedir(), 'AppData', 'Local', 'ms-playwright')
  if (!existsSync(cache)) return undefined
  for (const name of readdirSync(cache).filter((entry) => entry.startsWith('chromium')).sort().reverse()) {
    const dir = join(cache, name)
    for (const candidate of [join(dir, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe'), join(dir, 'chrome-win64', 'chrome.exe')]) {
      if (existsSync(candidate)) return candidate
    }
  }
  return undefined
}

const chrome = findChrome()
if (chrome === undefined) {
  console.log('bench: no Chromium found; skipping the frame measurement (set LOOM_CHROME)')
  process.exit(0)
}

const dir = mkdtempSync(join(tmpdir(), 'loom-bench-'))
const payload = {
  nodes: graph.nodes.slice(0, 8000),
  edges: graph.edges.slice(0, 20000),
}
const html = `<!doctype html><meta charset="utf-8"><title>bench pending</title>
<style>html,body{margin:0;background:#0d1117}canvas{display:block}</style>
<canvas id="c" width="1400" height="880"></canvas>
<script>${mathSource.replace(/<\/script>/g, '<\\/script>')}</script>
<script>
const graph = ${JSON.stringify(payload)}
const t0 = performance.now()
const positions = layoutGraph(graph.nodes, graph.edges)
const layoutMs = performance.now() - t0
const width = 1400, height = 880
const camera = fitCamera(positions, width, height)
const canvas = document.getElementById('c')
const ctx = canvas.getContext('2d')
const hubs = new Set(graph.nodes.slice(0, 10).map((node) => node.id))

function paint() {
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, width, height)
  ctx.lineWidth = 1
  ctx.strokeStyle = '#3d444d'
  ctx.globalAlpha = 0.5
  for (const edge of graph.edges) {
    const from = positions.get(edge.from)
    const to = positions.get(edge.to)
    if (!from || !to) continue
    ctx.beginPath()
    ctx.moveTo(from.x * camera.k + camera.tx, from.y * camera.k + camera.ty)
    ctx.lineTo(to.x * camera.k + camera.tx, to.y * camera.k + camera.ty)
    ctx.stroke()
  }
  ctx.globalAlpha = 0.95
  ctx.fillStyle = '#2f81f7'
  for (const node of graph.nodes) {
    const point = positions.get(node.id)
    if (!point) continue
    ctx.beginPath()
    ctx.arc(point.x * camera.k + camera.tx, point.y * camera.k + camera.ty, graphRadius(node, camera.k), 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.fillStyle = '#e6edf3'
  ctx.font = '11px sans-serif'
  for (const node of graph.nodes) {
    if (!hubs.has(node.id)) continue
    const point = positions.get(node.id)
    ctx.fillText(node.name, point.x * camera.k + camera.tx + 6, point.y * camera.k + camera.ty)
  }
}

function sample(flush) {
  const runs = []
  for (let index = 0; index < 60; index += 1) {
    const started = performance.now()
    paint()
    if (flush) ctx.getImageData(0, 0, 1, 1)
    runs.push(performance.now() - started)
  }
  runs.sort((left, right) => left - right)
  return { median: runs[30], p95: runs[57], max: runs[59] }
}

paint()
ctx.getImageData(0, 0, 1, 1)
const command = sample(false)
const flushed = sample(true)
document.title = 'BENCH ' + JSON.stringify({
  nodes: graph.nodes.length,
  edges: graph.edges.length,
  layoutMs,
  command,
  flushed,
})
</script>`
writeFileSync(join(dir, 'bench.html'), html, 'utf8')

const args = [
  '--headless',
  '--disable-gpu',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-extensions',
  '--window-size=1400,880',
  '--virtual-time-budget=30000',
  '--dump-dom',
  `file:///${join(dir, 'bench.html').replace(/\\/g, '/')}`,
]
if (chrome.endsWith('chrome-headless-shell.exe')) args.shift()
const out = execFileSync(chrome, args, { encoding: 'utf8', timeout: 120_000, maxBuffer: 64 * 1024 * 1024 })
rmSync(dir, { recursive: true, force: true })
const match = out.match(/BENCH (\{.*?\})</)
if (match === null) {
  console.error('bench: the browser page did not report a result')
  process.exit(1)
}
const result = JSON.parse(match[1])
console.log(`bench: browser layout ${result.layoutMs.toFixed(0)} ms for ${result.nodes} nodes / ${result.edges} edges`)
console.log(`bench: commands only  median ${result.command.median.toFixed(2)} ms  p95 ${result.command.p95.toFixed(2)} ms  max ${result.command.max.toFixed(2)} ms`)
console.log(`bench: with raster  median ${result.flushed.median.toFixed(2)} ms  p95 ${result.flushed.p95.toFixed(2)} ms  max ${result.flushed.max.toFixed(2)} ms`)
console.log(`bench: implied frame rate ${(1000 / result.flushed.median).toFixed(1)} fps (p95-limited ${(1000 / result.flushed.p95).toFixed(1)} fps)`)
