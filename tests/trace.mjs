// Trace, change-impact and graph comparison suites.
// Runs against the built host bundle so it exercises exactly what ships.

import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

import { internals } from '../lib/index.js'
import { createChecker } from './harness.mjs'

const run = promisify(execFile)
const {
  LoomGraph,
  makeNode,
  tracePath,
  parseUnifiedDiff,
  overlapsRanges,
  callersOf,
  riskOf,
  detectChanges,
  compareGraphs,
  traceEdgeTypes,
} = internals

const checker = createChecker()

// ---------------------------------------------------------------- trace_path

function chainGraph() {
  const graph = new LoomGraph('trace-fixture')
  const project = makeNode({ label: 'Project', name: 'trace-fixture', qname: 'trace-fixture' })
  graph.addNode(project)
  const a = makeNode({ label: 'Function', name: 'alpha', qname: 'trace-fixture.src.a.alpha', file: 'src/a.js', line: 1, endLine: 3 })
  const b = makeNode({ label: 'Function', name: 'beta', qname: 'trace-fixture.src.b.beta', file: 'src/b.js', line: 1, endLine: 3 })
  const c = makeNode({ label: 'Function', name: 'gamma', qname: 'trace-fixture.src.c.gamma', file: 'src/c.js', line: 1, endLine: 3 })
  const d = makeNode({ label: 'Function', name: 'delta', qname: 'trace-fixture.src.d.delta', file: 'src/d.js', line: 1, endLine: 3 })
  for (const node of [a, b, c, d]) graph.addNode(node)
  graph.addEdge({ type: 'CALLS', from: a.id, to: b.id, line: 2 })
  graph.addEdge({ type: 'CALLS', from: b.id, to: c.id, line: 2 })
  graph.addEdge({ type: 'CALLS', from: a.id, to: d.id, line: 3 })
  return { graph, a, b, c, d }
}

{
  const { graph, a, c } = chainGraph()
  const result = tracePath(graph, 'alpha', 'gamma', { depth: 4 })
  checker.equal('trace: finds a multi-step path', result.paths.length, 1)
  checker.equal('trace: path node count', result.paths[0].nodes.length, 3)
  checker.equal('trace: path edges are real CALLS', result.paths[0].edges.every((edge) => edge.type === 'CALLS'), true)
  checker.check('trace: path starts at the source', result.paths[0].nodes[0].id === a.id)
  checker.check('trace: path ends at the target', result.paths[0].nodes[2].id === c.id)

  const tooShallow = tracePath(graph, 'alpha', 'gamma', { depth: 1 })
  checker.equal('trace: depth limit blocks a two-hop path', tooShallow.paths.length, 0)

  const selfPath = tracePath(graph, 'alpha', 'alpha')
  checker.equal('trace: self path is a single node', selfPath.paths[0].nodes.length, 1)

  const missing = tracePath(graph, 'nope', 'gamma')
  checker.equal('trace: unknown source reports an error', missing.error, 'unknown start symbol: nope')
  checker.equal('trace: unknown source has no paths', missing.paths.length, 0)

  const unresolvedTarget = tracePath(graph, 'alpha', 'nope')
  checker.equal('trace: unknown target reports an error', unresolvedTarget.error, 'unknown target symbol: nope')

  let threw = ''
  try {
    tracePath(graph, 'alpha', 'gamma', { mode: 'telepathy' })
  } catch (error) {
    threw = error.message
  }
  checker.check('trace: unknown mode throws', threw.startsWith('unknown trace mode: telepathy'))

  checker.equal('trace: any mode spans all types', traceEdgeTypes('any'), undefined)
  checker.equal('trace: calls mode maps to CALLS edges', traceEdgeTypes('calls').includes('CALLS'), true)

  const backwards = tracePath(graph, 'gamma', 'alpha', { direction: 'both' })
  checker.equal('trace: both-direction search reaches upstream', backwards.paths.length >= 1, true)
  const forwardsOnly = tracePath(graph, 'gamma', 'alpha')
  checker.equal('trace: out-direction search cannot reach upstream', forwardsOnly.paths.length, 0)
}

// ------------------------------------------------------------ diff parsing

{
  const diff = [
    'diff --git a/src/a.js b/src/a.js',
    'index 1111111..2222222 100644',
    '--- a/src/a.js',
    '+++ b/src/a.js',
    '@@ -1,0 +2,3 @@',
    '+export function alpha() {',
    '+  return 1',
    '+}',
    'diff --git a/src/new.js b/src/new.js',
    'new file mode 100644',
    '@@ -0,0 +1,2 @@',
    '+one',
    '+two',
    'diff --git a/src/old.js b/src/old.js',
    'deleted file mode 100644',
    '@@ -1,2 +0,0 @@',
    '-gone',
    '-also gone',
    'diff --git a/src/from.js b/src/to.js',
    'rename to src/to.js',
  ].join('\n')
  const files = parseUnifiedDiff(diff)
  checker.equal('diff: four files parsed', files.length, 4)
  checker.equal('diff: added range parsed', files[0].ranges[0].start, 2)
  checker.equal('diff: added range count', files[0].ranges[0].count, 3)
  checker.equal('diff: plus lines counted', files[0].added, 3)
  checker.equal('diff: new file status', files[1].status, 'added')
  checker.equal('diff: deleted file status', files[2].status, 'deleted')
  checker.equal('diff: minus lines counted', files[2].removed, 2)
  checker.equal('diff: rename target', files[3].file, 'src/to.js')
  checker.equal('diff: rename status', files[3].status, 'renamed')
  checker.equal('diff: empty input', parseUnifiedDiff('').length, 0)

  const node = { line: 5, endLine: 9 }
  checker.equal('diff: range overlap hits', overlapsRanges(node, [{ start: 8, count: 2 }]), true)
  checker.equal('diff: range overlap misses', overlapsRanges(node, [{ start: 20, count: 2 }]), false)
  checker.equal('diff: insertion at the tail boundary hits', overlapsRanges(node, [{ start: 10, count: 0 }]), true)
  checker.equal('diff: insertion far away misses', overlapsRanges(node, [{ start: 40, count: 0 }]), false)
}

// ------------------------------------------------------------- risk + callers

{
  const { graph, a } = chainGraph()
  const callers = callersOf(graph, [graph.getNode(a.id)], 2)
  checker.equal('risk: no callers for a root function', callers.length, 0)

  const low = riskOf([], [])
  checker.equal('risk: empty change is low', low.level, 'low')
  const high = riskOf(
    [{ props: { exported: true } }, { props: { exported: true } }],
    [{ distance: 1 }, { distance: 1 }, { distance: 1 }, { distance: 1 }, { distance: 1 }, { distance: 1 }],
  )
  checker.equal('risk: big fan-in is high', high.level, 'high')
  checker.equal('risk: score is fanIn*2+exported', high.score, 12 + 2)
  checker.equal('risk: fan-in counted at distance 1', high.fanIn, 6)
}

// --------------------------------------------------------- detect_changes (git)

{
  const repo = await mkdtemp(join(tmpdir(), 'loom-trace-git-'))
  try {
    await mkdir(join(repo, 'src'), { recursive: true })
    await writeFile(join(repo, 'src', 'a.js'), 'export function alpha() {\n  return 1\n}\n', 'utf8')
    await writeFile(join(repo, 'README.md'), '# demo\n', 'utf8')
    await run('git', ['init', '-q'], { cwd: repo })
    await run('git', ['config', 'user.email', 'test@example.com'], { cwd: repo })
    await run('git', ['config', 'user.name', 'Test'], { cwd: repo })
    await run('git', ['add', '-A'], { cwd: repo })
    await run('git', ['commit', '-qm', 'initial'], { cwd: repo })

    await writeFile(join(repo, 'src', 'a.js'), 'export function alpha() {\n  return 2\n}\n\nexport function beta() {\n  return alpha()\n}\n', 'utf8')

    const graph = new LoomGraph('trace-fixture')
    graph.addNode(makeNode({ label: 'Project', name: 'trace-fixture', qname: 'trace-fixture' }))
    graph.addNode(makeNode({ label: 'Function', name: 'alpha', qname: 'trace-fixture.src.a.alpha', file: 'src/a.js', line: 1, endLine: 3, props: { exported: true } }))
    const beta = makeNode({ label: 'Function', name: 'beta', qname: 'trace-fixture.src.a.beta', file: 'src/a.js', line: 5, endLine: 7 })
    graph.addNode(beta)
    const caller = makeNode({ label: 'Function', name: 'caller', qname: 'trace-fixture.src.b.caller', file: 'src/b.js', line: 1, endLine: 3 })
    graph.addNode(caller)
    graph.addEdge({ type: 'CALLS', from: caller.id, to: beta.id, line: 2 })

    const changes = await detectChanges(graph, { root: repo, base: 'HEAD', callerDepth: 2 })
    checker.equal('changes: diff available in a git repo', changes.available, true)
    checker.equal('changes: one changed file', changes.files.length, 1)
    checker.equal('changes: changed file path', changes.files[0].file, 'src/a.js')
    const names = changes.changed.map((node) => node.name)
    checker.equal('changes: edited function detected', names.includes('alpha'), true)
    checker.equal('changes: added function detected', names.includes('beta'), true)
    checker.equal('changes: beta is not itself a changed caller', changes.callers.some((entry) => entry.node.name === 'beta'), false)
    checker.equal('changes: blast radius includes the caller', changes.callers.some((entry) => entry.node.name === 'caller'), true)
    checker.check('changes: risk is reported', ['low', 'medium', 'high'].includes(changes.risk.level))

    const outside = await detectChanges(graph, { root: join(repo, 'nope'), base: 'HEAD' })
    checker.equal('changes: missing root is handled', outside.available, false)
    checker.check('changes: missing root explains itself', typeof outside.reason === 'string' && outside.reason.length > 0)
    checker.equal('changes: missing root has no changed symbols', outside.changed.length, 0)
  } finally {
    await rm(repo, { recursive: true, force: true })
  }
}

// ------------------------------------------------------------ compare_graphs

{
  const before = new LoomGraph('cmp')
  before.addNode(makeNode({ label: 'Project', name: 'cmp', qname: 'cmp' }))
  before.addNode(makeNode({ label: 'Function', name: 'keep', qname: 'cmp.src.a.keep', file: 'src/a.js', line: 1 }))
  before.addNode(makeNode({ label: 'Function', name: 'gone', qname: 'cmp.src.a.gone', file: 'src/a.js', line: 5 }))
  const kept = before.nodesNamed('keep')[0]
  const goneNode = before.nodesNamed('gone')[0]
  before.addEdge({ type: 'CALLS', from: kept.id, to: goneNode.id, line: 2 })

  const after = new LoomGraph('cmp')
  after.addNode(makeNode({ label: 'Project', name: 'cmp', qname: 'cmp' }))
  after.addNode(makeNode({ label: 'Function', name: 'keep', qname: 'cmp.src.a.keep', file: 'src/a.js', line: 1 }))
  after.addNode(makeNode({ label: 'Function', name: 'fresh', qname: 'cmp.src.b.fresh', file: 'src/b.js', line: 1 }))

  const delta = compareGraphs(before, after)
  checker.equal('compare: one node added', delta.nodes.added.length, 1)
  checker.equal('compare: added node name', delta.nodes.added[0].name, 'fresh')
  checker.equal('compare: one node removed', delta.nodes.removed.length, 1)
  checker.equal('compare: removed node name', delta.nodes.removed[0].name, 'gone')
  checker.equal('compare: the dangling edge is removed', delta.edges.removed.length, 1)
  checker.equal('compare: no edges added', delta.edges.added.length, 0)
  checker.equal('compare: per-file deltas reported', delta.files.length, 2)
  checker.check('compare: unknown snapshots treated as empty', compareGraphs(undefined, undefined).nodes.added.length === 0)
}

if (checker.failures.length > 0) {
  console.error(`trace: ${checker.failures.length} check(s) failed`)
  for (const failure of checker.failures) console.error(`  - ${failure.label}${failure.detail ? ` (${failure.detail})` : ''}`)
  process.exit(1)
}
console.log(`trace: ${checker.passed} checks passed`)
