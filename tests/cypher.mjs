// Cypher subset suite: the parser refuses loudly, and the evaluator answers
// the structural questions an agent actually asks of a code graph.

import { createChecker } from './harness.mjs'
const { internals } = await import('../lib/index.js')
const { LoomGraph, makeNode, makeEdge, runCypher } = internals
const checker = createChecker()
const eq = (actual, expected, label) => checker.equal(label, actual, expected)
const ck = (condition, label) => checker.check(label, condition)

function fixture() {
  const graph = new LoomGraph('proj')
  const fileA = makeNode({ label: 'File', name: 'a.js', qname: 'proj.src.a', file: 'src/a.js', line: 1 })
  const fileB = makeNode({ label: 'File', name: 'b.js', qname: 'proj.src.b', file: 'src/b.js', line: 1 })
  const helper = makeNode({ label: 'Function', name: 'helper', qname: 'proj.src.b.helper', file: 'src/b.js', line: 3, props: { exported: true } })
  const cast = makeNode({ label: 'Function', name: 'cast', qname: 'proj.src.a.cast', file: 'src/a.js', line: 9, props: { exported: false } })
  const castAll = makeNode({ label: 'Function', name: 'castAll', qname: 'proj.src.a.castAll', file: 'src/a.js', line: 14, props: { exported: true } })
  const wizard = makeNode({ label: 'Class', name: 'Wizard', qname: 'proj.src.a.Wizard', file: 'src/a.js', line: 20 })
  for (const node of [fileA, fileB, helper, cast, castAll, wizard]) graph.addNode(node)
  graph.addEdge(makeEdge({ type: 'CONTAINS_FILE', from: graph.getNode(fileA.id).id, to: cast.id }))
  graph.addEdge(makeEdge({ type: 'DEFINES', from: fileB.id, to: helper.id }))
  graph.addEdge(makeEdge({ type: 'CALLS', from: cast.id, to: helper.id, line: 10 }))
  graph.addEdge(makeEdge({ type: 'CALLS', from: castAll.id, to: helper.id, line: 15 }))
  graph.addEdge(makeEdge({ type: 'CALLS', from: castAll.id, to: cast.id, line: 16 }))
  graph.addEdge(makeEdge({ type: 'DEFINES_METHOD', from: wizard.id, to: cast.id }))
  return { graph, helper, cast, castAll, wizard }
}

const { graph } = fixture()

// ------------------------------------------------------------------- basics
let result = runCypher(graph, 'MATCH (n:Function) RETURN n.name')
eq(result.rowCount, 3, 'label match returns every function')
eq(result.columns[0], 'n.name', 'column label defaults to the property path')

result = runCypher(graph, "MATCH (n:Function {name: 'cast'}) RETURN n.qname AS q")
eq(result.rowCount, 1, 'inline property map filters')
eq(result.rows[0].q, 'proj.src.a.cast', 'alias renames the column')

result = runCypher(graph, "MATCH (n:Function) WHERE n.name = 'helper' RETURN n.line AS line")
eq(result.rows[0].line, 3, 'WHERE equality compares')

result = runCypher(graph, 'MATCH (n:Function) WHERE n.line >= 9 AND n.name <> \'helper\' RETURN n.name AS name ORDER BY name ASC')
eq(result.rowCount, 2, 'comparison + AND narrows')
eq(result.rows[0].name, 'cast', 'ORDER BY asc sorts')

result = runCypher(graph, "MATCH (n:Function) WHERE NOT n.name = 'helper' RETURN n.name ORDER BY n.line DESC LIMIT 1")
eq(result.rowCount, 1, 'NOT + DESC + LIMIT')
eq(result.rows[0]['n.name'], 'castAll', 'limit takes the first ordered row')

result = runCypher(graph, 'MATCH (n:Function) RETURN n.name ORDER BY n.name SKIP 1 LIMIT 1')
eq(result.rows[0]['n.name'], 'castAll', 'SKIP skips from the ordered set')

result = runCypher(graph, 'MATCH (n) WHERE n.name IS NULL RETURN n.id')
eq(result.rowCount, 0, 'IS NULL matches nothing here')
result = runCypher(graph, 'MATCH (n:Function) WHERE n.name IS NOT NULL RETURN n.id')
eq(result.rowCount, 3, 'IS NOT NULL matches every function')

// ------------------------------------------------------------- relationships
result = runCypher(graph, 'MATCH (a:Function)-[:CALLS]->(b:Function) RETURN a.name AS caller, b.name AS callee ORDER BY caller')
eq(result.rowCount, 3, 'outgoing CALLS edges are traversed')
eq(result.rows[0].callee, 'helper', 'edge direction preserved')

result = runCypher(graph, 'MATCH (a:Function)<-[:CALLS]-(b:Function) RETURN a.name AS callee, b.name AS caller ORDER BY caller')
eq(result.rows[0].caller, 'cast', 'incoming traversal works')

result = runCypher(graph, 'MATCH (a:Function {name: \'helper\'})<-[:CALLS]-(b) RETURN b.name AS caller ORDER BY caller')
eq(result.rows.map((row) => row.caller).join(','), 'cast,castAll', 'callers of helper')

result = runCypher(graph, 'MATCH (a {name: \'cast\'})-[:CALLS]-(b) RETURN b.name AS other')
eq(result.rowCount, 2, 'undirected traversal reaches both sides')

result = runCypher(graph, 'MATCH (a {name: \'castAll\'})-[:CALLS*1..2]->(b:Function) RETURN DISTINCT b.name AS reach ORDER BY reach')
eq(result.rows.map((row) => row.reach).join(','), 'cast,helper', 'variable-length path is bounded and complete')

result = runCypher(graph, 'MATCH (a:Function {name: \'helper\'})-[r]->(b) RETURN r.type AS type')
eq(result.rowCount, 0, 'helper has no outgoing edge')
result = runCypher(graph, 'MATCH (a:Function {name: \'cast\'})-[r:CALLS]->(b) RETURN type(r) AS t, b.name AS target')
eq(result.rows[0].t, 'CALLS', 'type(r) reports the relationship type')
eq(result.rows[0].target, 'helper', 'relationship row binds the endpoint')

// --------------------------------------------------------------- aggregation
result = runCypher(graph, 'MATCH (n:Function) RETURN count(*) AS total')
eq(result.rows[0].total, 3, 'count(*) counts rows')

result = runCypher(graph, 'MATCH (a:Function)-[:CALLS]->(b) RETURN b.name AS callee, count(*) AS hits ORDER BY hits DESC, callee ASC')
eq(result.rows.length, 2, 'grouping by the non-aggregate column')
eq(result.rows[0].callee, 'helper', 'grouped count picks the busiest callee')
eq(result.rows[0].hits, 2, 'group count is correct')

result = runCypher(graph, 'MATCH (n:Function) RETURN collect(n.name) AS names ORDER BY names')
eq(Array.isArray(result.rows[0].names), true, 'collect returns a list')
eq(result.rows[0].names.length, 3, 'collect gathers every name')

result = runCypher(graph, 'MATCH (n:Function) RETURN min(n.line) AS low, max(n.line) AS high, sum(n.line) AS total')
eq(result.rows[0].low, 3, 'min')
eq(result.rows[0].high, 14, 'max')
eq(result.rows[0].total, 26, 'sum')

result = runCypher(graph, 'MATCH (n:Function) RETURN DISTINCT n.file AS file ORDER BY file')
eq(result.rowCount, 2, 'DISTINCT collapses duplicate files')

// ----------------------------------------------------------------- functions
result = runCypher(graph, "MATCH (n:Function {name: 'helper'}) RETURN labels(n) AS labels, id(n) AS id, keys(n) AS keys")
eq(result.rows[0].labels[0], 'Function', 'labels() returns the node label')
eq(typeof result.rows[0].id, 'string', 'id() returns the node id')
eq(result.rows[0].keys.join(','), 'exported', 'keys() lists stored properties')

result = runCypher(graph, "MATCH (n:Class) RETURN toUpper(n.name) AS upper, size(n.name) AS len")
eq(result.rows[0].upper, 'WIZARD', 'toUpper()')
eq(result.rows[0].len, 6, 'size() on a string')

result = runCypher(graph, 'MATCH (n:Function) RETURN coalesce(n.props.exports, n.name) AS value ORDER BY value LIMIT 1')
eq(result.rowCount, 1, 'coalesce falls through to the name')

// ------------------------------------------------------------ multi-pattern
result = runCypher(graph, 'MATCH (a:Function)-[:CALLS]->(b:Function), (c:Class)-[:DEFINES_METHOD]->(a) RETURN a.name AS method, c.name AS owner')
eq(result.rowCount, 1, 'comma-separated patterns join on shared variables')
eq(result.rows[0].owner, 'Wizard', 'join keeps the class')

// ------------------------------------------------------------- refusals
function refuses(text, message, detail = '') {
  try {
    runCypher(graph, text)
    ck(false, message)
  } catch (error) {
    eq(error.code, 'unsupported_cypher', `${message} (code)`)
    if (detail !== '') ck(String(error.message).includes(detail), `${message} (${detail})`)
  }
}

refuses('MATCH (n) WITH n RETURN n', 'WITH is refused', 'WITH')
refuses('MATCH (n) UNWIND [1,2] AS x RETURN x', 'UNWIND is refused', 'UNWIND')
refuses('MATCH (n) RETURN n UNION MATCH (m) RETURN m', 'UNION is refused', 'UNION')
refuses('MATCH (n) SET n.name = 1 RETURN n', 'SET is refused', 'read-only')
refuses('MATCH (n) DELETE n', 'DELETE is refused', 'read-only')
refuses('MATCH (n) RETURN CASE WHEN n.name = 1 THEN 1 ELSE 0 END', 'CASE is refused', 'CASE')
refuses('MATCH (n) RETURN fancy(n)', 'unknown function is refused', 'fancy')
refuses('MATCH (n) RETURN count(n) + unknownFn(n)', 'aggregate nesting is refused', 'COUNT')
refuses('MATCH (n) WHERE n.name =~ "x.*" RETURN n', 'regex operator is refused', 'expected RETURN')
refuses('MATCH (n) RETURN n LIMIT 1 OFFSET 2', 'OFFSET is refused', 'trailing input')
refuses('   ', 'empty query is refused', 'empty query')
refuses('MATCH (n)-[:CALLS*1..9]->(m) RETURN m', 'hop cap is enforced', '6 hops')
refuses('MATCH (n)', 'queries need a RETURN', 'RETURN')

// -------------------------------------------------------------- pagination
result = runCypher(graph, 'MATCH (n) RETURN n.id AS id', { limit: 2 })
eq(result.rowCount, 2, 'option limit caps the page')
eq(result.truncated, true, 'option limit flags truncation')
result = runCypher(graph, 'MATCH (n) RETURN n.id AS id', { limit: 500 })
eq(result.truncated, false, 'no truncation under the ceiling')
eq(typeof result.took, 'number', 'took is reported')

// Determinism: same query twice, same rows.
const first = JSON.stringify(runCypher(graph, 'MATCH (n:Function) RETURN n.name AS n ORDER BY n').rows)
const second = JSON.stringify(runCypher(graph, 'MATCH (n:Function) RETURN n.name AS n ORDER BY n').rows)
eq(first, second, 'queries are deterministic')

if (checker.failures.length > 0) {
  console.error(`cypher: ${checker.failures.length} failure(s)`)
  for (const failure of checker.failures) console.error(`  ✗ ${failure.label} — ${failure.detail ?? ''}`)
  process.exit(1)
}
console.log(`cypher: ${checker.passed} checks passed`)
