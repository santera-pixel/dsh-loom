// Graph model: merge semantics, indexes, traversal, and JSON round-trips.
import { createChecker } from './harness.mjs'

const { internals } = await import('../lib/index.js')
const { LoomGraph, nodeIdOf, edgeIdOf, makeNode } = internals
const checker = createChecker()

const PROJECT = 'demo-1234'

function node(graph, label, qname, extra = {}) {
  const name = qname.split('.').pop()
  return graph.addNode({ id: nodeIdOf(PROJECT, label, qname), label, name, qname, ...extra })
}

function linked(graph, type, from, to, extra = {}) {
  return graph.addEdge({ type, from: from.id, to: to.id, ...extra })
}

function fixture() {
  const graph = new LoomGraph(PROJECT)
  const file = node(graph, 'File', `${PROJECT}.src.a`)
  const wizard = node(graph, 'Class', `${PROJECT}.src.a.Wizard`, { file: 'src/a.js', line: 3, endLine: 9 })
  const cast = node(graph, 'Method', `${PROJECT}.src.a.Wizard.cast`, { file: 'src/a.js', line: 4, endLine: 6, props: { signature: 'cast(spell)' } })
  const helperFile = node(graph, 'File', `${PROJECT}.src.b`)
  const helper = node(graph, 'Function', `${PROJECT}.src.b.helper`, { file: 'src/b.js', line: 1, endLine: 3 })
  linked(graph, 'DEFINES', file, wizard, { line: 3 })
  linked(graph, 'DEFINES_METHOD', wizard, cast, { line: 4 })
  linked(graph, 'CONTAINS_FILE', file, wizard)
  linked(graph, 'CALLS', cast, helper, { line: 5 })
  linked(graph, 'CALLS', wizard, helper, { line: 8 })
  return { graph, file, wizard, cast, helperFile, helper }
}

// --- construction ---------------------------------------------------------
{
  const graph = new LoomGraph(PROJECT)
  checker.equal('project is remembered', graph.project, PROJECT)
  checker.equal('starts empty', graph.nodes.size, 0)
}
{
  const graph = new LoomGraph(PROJECT)
  const odd = graph.addNode({ id: 'n_1', label: 'NotALabel', name: 'x', qname: 'p.x' })
  checker.equal('unknown label falls back to Variable', odd.label, 'Variable')
  const noId = graph.addNode({ label: 'Function', name: 'y' })
  checker.equal('node without id is rejected', noId, undefined)
  checker.equal('rejected node is not stored', graph.nodes.size, 1)
  const derived = graph.addNode(makeNode({ label: 'Function', name: 'z', qname: 'p.z' }))
  checker.check('makeNode derives an id from the qname', typeof derived?.id === 'string' && derived.id.startsWith('n_'))
}
{
  const graph = new LoomGraph(PROJECT)
  const first = node(graph, 'Class', `${PROJECT}.a.Wizard`, { props: { doc: 'kept' }, line: 2 })
  const again = graph.addNode({ id: 'n_other', label: 'Class', name: 'Wizard', qname: `${PROJECT}.a.Wizard`, props: { extra: 1 }, endLine: 7 })
  checker.equal('same qname merges into one node', graph.nodes.size, 1)
  checker.equal('merge returns the existing node', again.id, first.id)
  checker.equal('merge keeps earlier props', again.props.doc, 'kept')
  checker.equal('merge adds new props', again.props.extra, 1)
  checker.equal('merge fills a missing endLine', again.endLine, 7)
}

// --- lookup ---------------------------------------------------------------
{
  const { graph, wizard, cast } = fixture()
  checker.equal('resolve by qualified name', graph.resolveNode(`${PROJECT}.src.a.Wizard`)?.id, wizard.id)
  checker.equal('resolve by id', graph.resolveNode(cast.id)?.id, cast.id)
  checker.equal('resolve by unique bare name', graph.resolveNode('helper')?.name, 'helper')
  checker.equal('resolve is case-insensitive on names', graph.resolveNode('HELPER')?.name, 'helper')
  checker.equal('resolve of unknown name is undefined', graph.resolveNode('nope'), undefined)
  checker.equal('resolve of empty string is undefined', graph.resolveNode('  '), undefined)
}
{
  const graph = new LoomGraph(PROJECT)
  node(graph, 'Function', `${PROJECT}.a.run`)
  node(graph, 'Function', `${PROJECT}.b.run`)
  checker.equal('ambiguous bare name resolves to undefined', graph.resolveNode('run'), undefined)
  checker.equal('nodesNamed lists both', graph.nodesNamed('run').length, 2)
  checker.equal('qname still resolves when ambiguous', graph.resolveNode(`${PROJECT}.b.run`)?.qname, `${PROJECT}.b.run`)
}
{
  const { graph } = fixture()
  const inA = graph.nodesInFile('src/a.js')
  checker.equal('nodesInFile counts symbols', inA.length, 2)
  checker.equal('nodesInFile is in source order', inA[0].line <= inA[1].line, true)
  checker.check('files() lists both files', graph.files().includes('src/a.js') && graph.files().includes('src/b.js'))
  checker.equal('nodesInFile of unknown file is empty', graph.nodesInFile('src/none.js').length, 0)
}

// --- edges ----------------------------------------------------------------
{
  const { graph, cast, helper, wizard } = fixture()
  checker.equal('edge without endpoints is dropped', graph.addEdge({ type: 'CALLS', from: 'n_missing', to: helper.id }), undefined)
  checker.equal('self edge is dropped', graph.addEdge({ type: 'CALLS', from: cast.id, to: cast.id }), undefined)
  checker.check('SIMILAR_TO self edge is allowed', graph.addEdge({ type: 'SIMILAR_TO', from: cast.id, to: cast.id }) !== undefined)
  const dup = graph.addEdge({ type: 'CALLS', from: cast.id, to: helper.id, line: 99 })
  checker.equal('duplicate edge folds', graph.edges.size, 6)
  checker.equal('folded edge keeps the original line', dup.line, 5)
  checker.equal('callers sees CALLS', graph.callers(helper.id).length, 2)
  checker.equal('callees sees CALLS', graph.callees(cast.id).map((entry) => entry.name).join(','), 'helper')
  checker.equal('outgoing filter by type', graph.outgoing(wizard.id, ['DEFINES_METHOD']).length, 1)
  checker.equal('incoming filter by type', graph.incoming(wizard.id, ['DEFINES']).length, 1)
  checker.equal('neighbours follows outgoing edges by default', graph.neighbours(cast.id).length, 1)
  checker.equal('neighbours can be undirected', graph.neighbours(helper.id, undefined, 'both').length, 2)
}
{
  const { graph, cast, helper } = fixture()
  checker.equal('edge ids are stable', edgeIdOf('CALLS', cast.id, helper.id), edgeIdOf('CALLS', cast.id, helper.id))
  checker.check('edge id is namespaced', edgeIdOf('CALLS', cast.id, helper.id).startsWith('e_'))
}

// --- stats + JSON ---------------------------------------------------------
{
  const { graph } = fixture()
  const stats = graph.stats()
  checker.equal('stats counts nodes', stats.nodes, 5)
  checker.equal('stats counts edges', stats.edges, 5)
  checker.equal('stats counts files', stats.files, 2)
  checker.check('stats has label buckets', stats.byLabel.Class === 1 && stats.byLabel.Method === 1)
  checker.check('stats has edge buckets', stats.byType.CALLS === 2)
  checker.equal('topFiles is capped', stats.topFiles.length <= 10, true)
}
{
  const { graph } = fixture()
  const payload = graph.toJSON()
  checker.equal('payload carries the format version', payload.version, 1)
  checker.equal('payload carries the project', payload.project, PROJECT)
  const restored = LoomGraph.fromJSON(payload)
  checker.equal('round-trip keeps nodes', restored.nodes.size, graph.nodes.size)
  checker.equal('round-trip keeps edges', restored.edges.size, graph.edges.size)
  checker.equal('round-trip keeps lookup by qname', restored.resolveNode(`${PROJECT}.src.a.Wizard.cast`)?.name, 'cast')
  checker.equal('round-trip keeps traversal', restored.callers(graph.resolveNode('helper').id).length, 2)
  checker.equal('second serialisation is identical', JSON.stringify(restored.toJSON()), JSON.stringify(payload))
}
{
  checker.equal(
    'fromJSON refuses a non-object payload',
    (() => {
      try {
        LoomGraph.fromJSON(undefined)
        return 'no throw'
      } catch (error) {
        return error.message
      }
    })(),
    'graph payload is not an object',
  )
  checker.equal(
    'fromJSON refuses a payload without a nodes array',
    (() => {
      try {
        LoomGraph.fromJSON({ nodes: 'nope' })
        return 'no throw'
      } catch (error) {
        return error.message
      }
    })(),
    'graph payload has no nodes array',
  )
  const junk = LoomGraph.fromJSON({ nodes: [], edges: [{}] })
  checker.equal('fromJSON ignores junk nodes', junk.nodes.size, 0)
  checker.equal('fromJSON ignores junk edges', junk.edges.size, 0)
}

// --- schema ---------------------------------------------------------------
{
  const schema = internals.graphSchemaSummary()
  checker.check('schema lists 28 labels', Array.isArray(schema.labels) && schema.labels.length >= 28)
  checker.check('schema lists edge types', Array.isArray(schema.edgeTypes) && schema.edgeTypes.includes('CALLS'))
}

const failures = checker.failures
if (failures.length > 0) {
  console.error(`graph: ${failures.length} check(s) failed`)
  for (const failure of failures) console.error(`  - ${failure.label}${failure.detail ? ` (${failure.detail})` : ''}`)
  process.exit(1)
}
console.log(`graph: ${checker.passed} checks passed`)
