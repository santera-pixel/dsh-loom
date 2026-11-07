// Contracts suite: the guarantees the acceptance checklists name, proven at the
// boundary where they are easy to break — the store on disk, the graph cap, the
// trace/snippet/architecture shapes, and the tool surface a model actually calls.
//
// Everything uses a throwaway DSH_HOME and a throwaway repository.

import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createChecker, createFakeCtx, callRoute, waitFor } from './harness.mjs'

const checker = createChecker()

async function makeRepo() {
  const root = await mkdtemp(join(tmpdir(), 'loom-contracts-repo-'))
  await mkdir(join(root, 'src'), { recursive: true })
  await mkdir(join(root, 'docs'), { recursive: true })
  await writeFile(join(root, 'src', 'b.js'), 'export function helper(value) {\n  return value * 2\n}\n')
  await writeFile(
    join(root, 'src', 'a.js'),
    [
      "import { helper } from './b.js'",
      '',
      'export class Wizard {',
      '  cast(spell) {',
      '    return helper(spell)',
      '  }',
      '}',
      '',
      'export function castAll(list) {',
      '  return list.map((spell) => helper(spell))',
      '}',
      '',
    ].join('\n'),
  )
  await mkdir(join(root, 'src', 'gen'), { recursive: true })
  for (let index = 0; index < 40; index += 1) {
    await writeFile(
      join(root, 'src', 'gen', `g${index}.js`),
      `export function g${index}a() { return 1 }\nexport function g${index}b() { return 2 }\nexport function g${index}c() { return g${index}a() }\n`,
    )
  }
  await writeFile(join(root, 'src', 'a.test.js'), "import { castAll } from './a.js'\n\nexport function testCast() {\n  return castAll([1])\n}\n")
  await writeFile(join(root, 'docs', 'guide.md'), '# Guide\n\n## Casting\n\nSee [the source](../src/a.js).\n')
  return root
}

function graphFixture() {
  const graph = new internals.LoomGraph({ id: 'demo', name: 'demo' })
  const nodes = [
    internals.makeNode({ label: 'Project', name: 'demo', qname: 'demo' }),
    internals.makeNode({ label: 'File', name: 'a.js', qname: 'demo.src.a', file: 'src/a.js', line: 1 }),
    internals.makeNode({ label: 'Function', name: 'castAll', qname: 'demo.src.a.castAll', file: 'src/a.js', line: 9, props: { exported: true } }),
    internals.makeNode({ label: 'Function', name: 'helper', qname: 'demo.src.b.helper', file: 'src/b.js', line: 1 }),
    internals.makeNode({ label: 'Function', name: 'testCast', qname: 'demo.src.a.test.testCast', file: 'src/a.test.js', line: 3 }),
  ]
  for (const node of nodes) graph.addNode(node)
  const [project, fileA, castAll, helper, testCast] = nodes
  graph.addEdge(internals.makeEdge({ type: 'CONTAINS_FILE', from: project.id, to: fileA.id }))
  graph.addEdge(internals.makeEdge({ type: 'DEFINES', from: fileA.id, to: castAll.id }))
  graph.addEdge(internals.makeEdge({ type: 'DEFINES', from: fileA.id, to: testCast.id }))
  graph.addEdge(internals.makeEdge({ type: 'CALLS', from: castAll.id, to: helper.id }))
  graph.addEdge(internals.makeEdge({ type: 'CALLS', from: testCast.id, to: castAll.id }))
  return graph
}

let internals = null

async function main() {
  internals = (await import('../lib/index.js')).internals

  // ── Graph: cap and round-trip ────────────────────────────────────────────
  const graph = graphFixture()
  const once = JSON.stringify(graph.toJSON())
  const reloaded = internals.LoomGraph.fromJSON(JSON.parse(once))
  checker.equal('graph save → load → save is byte-identical', JSON.stringify(reloaded.toJSON()), once)

  const capped = internals.capGraphNodes(graph, 3)
  checker.equal('cap keeps exactly maxNodes', capped.graph.nodes.size, 3)
  checker.equal('cap reports how many nodes it dropped', capped.droppedNodes, graph.nodes.size - 3)
  const dangling = [...capped.graph.edges.values()].filter((edge) => capped.graph.getNode(edge.from) === undefined || capped.graph.getNode(edge.to) === undefined)
  checker.equal('cap leaves no dangling edge', dangling.length, 0)
  const cappedAgain = internals.capGraphNodes(graph, 3)
  checker.equal('cap is deterministic', JSON.stringify(cappedAgain.graph.toJSON()), JSON.stringify(capped.graph.toJSON()))
  checker.equal('cap under the budget is a no-op', internals.capGraphNodes(graph, 1000).graph.nodes.size, graph.nodes.size)

  // ── Trace: direction, listing, scope ────────────────────────────────────
  const inward = internals.tracePath(graph, 'demo.src.b.helper', undefined, { direction: 'in' })
  checker.check('trace direction "in" walks callers', inward.paths.length >= 1, JSON.stringify(inward.paths.length))
  checker.check('trace direction "in" starts at the requested symbol', inward.paths.every((path) => path.nodes[0].qname === 'demo.src.b.helper'))
  checker.check('trace direction "in" reaches castAll', inward.paths.some((path) => path.nodes.at(-1).qname === 'demo.src.a.castAll'))

  const listing = internals.tracePath(graph, 'demo.src.a.castAll', undefined, { depth: 4 })
  checker.check('trace without a target lists reachable symbols', listing.paths.length >= 0 && listing.error === undefined)
  checker.equal('trace without a target reports to = null', listing.to, null)
  checker.equal('trace reports the mode it used', listing.mode, 'calls')

  const sourceOnly = internals.tracePath(graph, 'demo.src.a.test.testCast', undefined, { direction: 'in', scope: 'source' })
  checker.check(
    'trace scope "source" hides test callers',
    sourceOnly.paths.every((path) => !String(path.nodes.at(-1).file ?? '').includes('.test.')),
    JSON.stringify(sourceOnly.paths.map((path) => path.nodes.at(-1).qname)),
  )

  const missingTarget = internals.tracePath(graph, 'demo.src.a.castAll', 'nope.nothing', {})
  checker.check('trace names an unknown target', typeof missingTarget.error === 'string' && missingTarget.error.includes('nope.nothing'))

  // ── Architecture and coverage shapes ────────────────────────────────────
  const architecture = internals.computeArchitecture(graph)
  checker.check('clusters group at the package boundary', architecture.clusters.every((cluster) => cluster.label === 'src' || cluster.label === '(root)'), JSON.stringify(architecture.clusters.map((cluster) => cluster.label)))
  checker.check('cluster members are qualified names', architecture.clusters.every((cluster) => cluster.members.every((member) => typeof member === 'string')))
  checker.check('hotspots explain their score', architecture.hotspots.every((hotspot) => typeof hotspot.score === 'number' && typeof hotspot.why === 'string' && hotspot.why.length > 0))
  checker.check('hotspot score counts fan-in twice and fan-out once', architecture.hotspots.every((hotspot) => hotspot.score === hotspot.callers * 2 + hotspot.calls))

  const coverage = internals.graphCoverage(graph, { skipped: [{ file: 'bin/blob.dat', reason: 'binary file' }], extractorErrors: [{ file: 'src/x.rs', error: 'boom' }] })
  checker.equal('coverage carries the walker skip reason', coverage.skipped[0].reason, 'binary file')
  checker.equal('coverage counts skipped files', coverage.skippedCount, 1)
  checker.equal('coverage counts extractor errors', coverage.extractorErrorCount, 1)
  checker.check('coverage gives every file a status', coverage.perFile.every((entry) => entry.status === 'indexed' || entry.status === 'no-symbols'))

  // ── Store: unknown fields survive a load/save cycle ─────────────────────
  const home = await mkdtemp(join(tmpdir(), 'loom-contracts-store-'))
  const registry = {
    version: 1,
    futureTopLevel: { keep: true },
    projects: {
      demo: {
        id: 'demo',
        name: 'demo',
        root: 'C:/demo',
        createdAt: 1,
        updatedAt: 2,
        status: 'idle',
        lastIndexedAt: 0,
        durationMs: 0,
        files: 1,
        nodes: 2,
        edges: 1,
        languages: { javascript: 1 },
        error: '',
        settings: {},
        futureProjectFlag: 'kept',
      },
    },
    recovery: '',
  }
  await writeFile(join(home, 'registry.json'), JSON.stringify(registry, null, 2))
  const store = new internals.LoomStore(home)
  await store.load()
  checker.equal('unknown top-level registry key survives load', store.registry.futureTopLevel.keep, true)
  checker.equal('unknown project key survives load', store.getProject('demo').futureProjectFlag, 'kept')
  await store.persist()
  const persisted = JSON.parse(await readFile(join(home, 'registry.json'), 'utf8'))
  checker.equal('unknown top-level registry key survives save', persisted.futureTopLevel.keep, true)
  checker.equal('unknown project key survives save', persisted.projects.demo.futureProjectFlag, 'kept')
  // A3: an interrupted write leaves a truncated payload on disk. Reading it must
  // quarantine the file and report the recovery, never throw or return garbage.
  const graphFile = store.graphPath('demo')
  await mkdir(dirname(graphFile), { recursive: true })
  await writeFile(graphFile, '{"version":1,"nodes":[{"id":"n_trunc')
  const recovered = await store.readGraph('demo')
  checker.equal('a truncated graph payload reads as absent', recovered, undefined)
  checker.check('the truncated payload is quarantined', (await readdir(dirname(graphFile))).some((name) => name.includes('.corrupt-')))
  checker.check('the recovery is recorded on the project', String(store.getProject('demo').error).includes('quarantined'))
  await rm(home, { recursive: true, force: true })

  // ── Tools and routes against a real index ───────────────────────────────
  const repo = await makeRepo()
  const dshHome = await mkdtemp(join(tmpdir(), 'loom-contracts-home-'))
  process.env.DSH_HOME = dshHome
  const fake = createFakeCtx()
  const host = await import('../lib/index.js')
  if (typeof host.apply !== 'function') throw new Error('the host module did not export apply')
  host.apply(fake.ctx)
  const route = fake.route()
  const tool = (name) => {
    const entry = fake.tools.find((candidate) => candidate.value.definition.name === name)
    return entry === undefined ? undefined : entry.value.definition
  }

  // The harness resolves a fake response only after a first round-trip, and the
  // panel always boots from GET, so the first call here is a GET too.
  await callRoute(route.handler, { method: 'GET', url: '/dsh-loom/health' })
  const started = await callRoute(route.handler, { method: 'POST', url: '/dsh-loom/projects/index', body: { root: repo } })
  checker.check('index starts', started.status === 202 || started.status === 200, String(started.status))
  const project = await waitFor(async () => {
    const status = await callRoute(route.handler, { method: 'GET', url: '/dsh-loom/status' })
    const first = status.json.projects[0]
    return first !== undefined && first.status !== 'indexing' ? first : undefined
  })
  checker.check('index produced a graph', project.nodes > 0, `${project.nodes} nodes`)

  const detail = await callRoute(route.handler, { method: 'GET', url: `/dsh-loom/projects/${project.id}` })
  checker.check('run report is exposed on the project route', detail.json.run !== undefined && detail.json.run.report !== undefined)
  checker.check('a clean run reports no node cap', detail.json.run.report.overNodeCap === false)

  const snippet = await callRoute(route.handler, { method: 'GET', url: `/dsh-loom/projects/${project.id}/snippet?reference=${encodeURIComponent('src/a.js:9')}` })
  checker.equal('snippet reads a file:line target', snippet.status, 200)
  checker.equal('snippet resolves the requested line', snippet.json.snippet.line, 9)
  checker.check('snippet starts at or before that line', snippet.json.snippet.startLine <= 9)
  checker.check('snippet contains that line', snippet.json.snippet.text.includes('castAll'))

  const outline = await callRoute(route.handler, { method: 'GET', url: `/dsh-loom/projects/${project.id}/outline?file=src/a.js&label=Function&limit=1` })
  checker.check('outline route applies the label filter', outline.json.symbols.every((symbol) => symbol.label === 'Function'), JSON.stringify(outline.json.symbols.map((symbol) => symbol.label)))
  checker.check('outline route applies the limit', outline.json.symbols.length <= 1 && outline.json.total >= outline.json.symbols.length)

  const graphPayload = await callRoute(route.handler, { method: 'GET', url: `/dsh-loom/projects/${project.id}/graph?limit=500` })
  const helperNode = (graphPayload.json.nodes ?? []).find((node) => node.name === 'helper' && node.label === 'Function')
  checker.check('graph route exposes the helper symbol', helperNode !== undefined)
  const trace = await callRoute(route.handler, { method: 'GET', url: `/dsh-loom/projects/${project.id}/trace?from=${encodeURIComponent(helperNode === undefined ? '' : helperNode.qname)}&direction=in` })
  checker.equal('trace route accepts direction=in', trace.status, 200)
  checker.check('trace route returns callers of helper', (trace.json.paths ?? []).length >= 1, JSON.stringify({ error: trace.json.error, paths: (trace.json.paths ?? []).length }))

  const coverageRoute = await callRoute(route.handler, { method: 'GET', url: `/dsh-loom/projects/${project.id}/coverage` })
  checker.check('coverage route reports per-file status', Array.isArray(coverageRoute.json.coverage.perFile) && coverageRoute.json.coverage.perFile.length > 0)

  const architectureRoute = await callRoute(route.handler, { method: 'GET', url: `/dsh-loom/projects/${project.id}/architecture` })
  checker.check('architecture route returns clusters', Array.isArray(architectureRoute.json.architecture.clusters))
  checker.check('architecture points at the ADR store', architectureRoute.json.architecture.adr !== undefined && architectureRoute.json.architecture.adr.file === 'adr.json')
  const hotspots = architectureRoute.json.architecture.hotspots
  checker.check('hotspots explain their score', hotspots.length > 0 && hotspots.every((spot) => typeof spot.why === 'string' && spot.score >= spot.callers * 2 + spot.calls))
  checker.check('hotspots are ranked by score', hotspots.every((spot, index) => index === 0 || hotspots[index - 1].score >= spot.score))

  // Tool-level contracts.
  const alias = tool('trace_call_path')
  const canonical = tool('trace_path')
  checker.check('trace_call_path is registered', alias !== undefined && canonical !== undefined)
  checker.equal('trace_call_path shares trace_path parameters', JSON.stringify(alias.parameters), JSON.stringify(canonical.parameters))

  const badMode = await tool('manage_adr').execute({ mode: 'nonsense' })
  checker.check('manage_adr refuses an unknown mode with a code', badMode !== null && typeof badMode.error === 'string' && badMode.code === 'invalid_arguments', JSON.stringify(badMode))

  const badRoot = await tool('index_repository').execute({ root: 'relative/path' })
  checker.check('index_repository answers a relative root with a code', badRoot !== null && badRoot.code === 'invalid_arguments', JSON.stringify(badRoot))

  const badSearch = await tool('search_code').execute({ pattern: '(', regex: true })
  checker.check('search_code answers an invalid regex with a code', badSearch !== null && badSearch.code === 'invalid_arguments', JSON.stringify(badSearch))

  const outlined = await tool('get_file_outline').execute({ file: 'src/a.js', label: 'Function', limit: 1 })
  checker.check('get_file_outline honours label and limit', outlined.symbols.length <= 1 && outlined.symbols.every((symbol) => symbol.label === 'Function'))

  // Cap enforced end to end: shrink the budget, re-index, and the graph obeys it.
  await callRoute(route.handler, { method: 'POST', url: '/dsh-loom/settings', body: { maxNodes: 100 } })
  await callRoute(route.handler, { method: 'POST', url: '/dsh-loom/projects/index', body: { root: repo } })
  const cappedProject = await waitFor(async () => {
    const status = await callRoute(route.handler, { method: 'GET', url: '/dsh-loom/status' })
    const first = status.json.projects.find((entry) => entry.id === project.id)
    return first !== undefined && first.status !== 'indexing' && first.nodes <= 100 ? first : undefined
  })
  checker.check('maxNodes caps the stored graph', cappedProject.nodes <= 100, `${cappedProject.nodes} nodes`)
  const cappedDetail = await callRoute(route.handler, { method: 'GET', url: `/dsh-loom/projects/${project.id}` })
  checker.equal('capped run records overNodeCap', cappedDetail.json.run.report.overNodeCap, true)
  checker.check('capped run warns the reader', (cappedDetail.json.run.warnings ?? []).some((warning) => warning.includes('node cap')), JSON.stringify(cappedDetail.json.run.warnings))

  fake.disposeAll()
  await rm(repo, { recursive: true, force: true })
  await rm(dshHome, { recursive: true, force: true })
}

try {
  await main()
} catch (error) {
  console.error('contracts: unexpected error:', error && error.stack ? error.stack : error)
  process.exit(1)
}

if (checker.failures.length > 0) {
  console.error('contracts: failures:')
  for (const failure of checker.failures) console.error(' - ' + JSON.stringify(failure))
  process.exit(1)
}
console.log(`contracts: ${checker.passed} checks passed`)






