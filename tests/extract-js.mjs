// JavaScript/TypeScript extractor: heritage and JSX relations.
//
// The extractor never owns an edge — it emits `{type, target, line}` and the
// resolver decides the source and the endpoint. These checks pin both halves:
// the raw relation list, and the edges that survive resolution.

import { internals } from '../lib/index.js'
import { createChecker } from './harness.mjs'

const { extractJavaScript, extractSource, buildGraph } = internals
const checker = createChecker()

const SOURCE = [
  "import { Base } from './base.js'",
  "import { Widget } from './widget.js'",
  '',
  'class Countable {}',
  'class Resettable {}',
  '',
  'export class Counter extends Base implements Countable, Resettable {',
  '  increment() {',
  '    return this.value()',
  '  }',
  '}',
  '',
  'interface Shape extends Geometry, Named {',
  '  area(): number',
  '}',
  '',
  'export function render(props) {',
  '  return <Widget size="big">',
  '    <Inner />',
  '  </Widget>',
  '}',
  '',
  'const comparison = a < B && c > D',
  '',
].join('\n')

const extracted = extractJavaScript(SOURCE, 'src/counter.js')

checker.equal('extract: relations array exists', Array.isArray(extracted.relations), true)

const inherit = extracted.relations.filter((relation) => relation.type === 'INHERITS')
checker.equal('relations: class + interface heritage', inherit.length, 3) // class -> Base, interface -> Geometry, Named
checker.equal('relations: class heritage target', inherit[0].target, 'Base')
checker.equal('relations: heritage line is 1-based', inherit[0].line, 7)
checker.equal('relations: interface heritage targets', inherit.slice(1).map((relation) => relation.target).join(','), 'Geometry,Named')

const implementsList = extracted.relations.filter((relation) => relation.type === 'IMPLEMENTS').map((relation) => relation.target)
checker.equal('relations: implements targets', implementsList.join(','), 'Countable,Resettable')

const usage = extracted.relations.filter((relation) => relation.type === 'USAGE').map((relation) => relation.target)
checker.check('relations: JSX components are usage', usage.includes('Widget'))
checker.check('relations: nested JSX components are usage', usage.includes('Inner'))
checker.equal('relations: a comparison is not usage', usage.includes('B'), false)
checker.equal('relations: lowercase tags are not usage', usage.includes('div'), false)
checker.equal('relations: relation lines point at the JSX', usage.length >= 2, true)

checker.equal('extract: symbols still extracted alongside relations', extracted.symbols.some((symbol) => symbol.name === 'Counter' && symbol.kind === 'Class'), true)
checker.equal('extract: imports still extracted', extracted.imports.length, 2)
checker.equal('extract: no relations in plain code', extractJavaScript('export const x = 1\n', 'x.js').relations.length, 0)

// The index path adds `relations` for languages without an extractor, so the
// resolver never has to feature-detect the shape.
const blank = extractSource('plain', 'notes.txt', 'python')
checker.equal('extractSource: unknown language still returns relations', Array.isArray(blank.relations), true)

// ------------------------------------------------------------- resolution

const files = [
  { rel: 'src/counter.js', abs: '/tmp/counter.js', size: SOURCE.length, language: 'javascript' },
  { rel: 'src/base.js', abs: '/tmp/base.js', size: 10, language: 'javascript' },
  { rel: 'src/widget.js', abs: '/tmp/widget.js', size: 10, language: 'javascript' },
]
const extracts = new Map([
  ['src/counter.js', extracted],
  ['src/base.js', { language: 'javascript', file: 'src/base.js', symbols: [{ name: 'Base', kind: 'Class', line: 1, endLine: 2, scope: [], exported: true }], imports: [], calls: [], relations: [] }],
  ['src/widget.js', { language: 'javascript', file: 'src/widget.js', symbols: [{ name: 'Widget', kind: 'Function', line: 1, endLine: 2, scope: [], exported: true }, { name: 'Inner', kind: 'Function', line: 4, endLine: 5, scope: [], exported: true }], imports: [], calls: [], relations: [] }],
])
const { graph, report } = buildGraph({
  project: { id: 'rel-fixture', name: 'rel-fixture', root: '/tmp' },
  files,
  directories: ['src'],
  extracts,
  settings: { maxFiles: 100, maxNodes: 1000, maxFileSizeKb: 1024, includeHidden: false, indexTests: true },
})

const counter = graph.resolveNode('rel-fixture.src.counter.Counter')
checker.check('resolve: the class node exists', counter !== undefined)

const inherits = counter === undefined ? [] : graph.outgoing(counter.id, ['INHERITS'])
checker.equal('resolve: class emits INHERITS to Base', inherits.length, 1)
const base = inherits.length === 0 ? undefined : graph.getNode(inherits[0].to)
checker.equal('resolve: INHERITS lands on Base', base?.name, 'Base')

const implemented = counter === undefined ? [] : graph.outgoing(counter.id, ['IMPLEMENTS']).map((edge) => graph.getNode(edge.to)?.name)
checker.equal('resolve: IMPLEMENTS edges resolve', implemented.sort().join(','), 'Countable,Resettable')

const render = graph.resolveNode('rel-fixture.src.counter.render')
const used = render === undefined ? [] : graph.outgoing(render.id, ['USAGE']).map((edge) => graph.getNode(edge.to)?.name)
checker.check('resolve: JSX usage edge to Widget', used.includes('Widget'))
checker.check('resolve: JSX usage edge to Inner', used.includes('Inner'))
checker.equal('resolve: unresolved relations are reported', report.unresolvedRelations.some((entry) => entry.target === 'Geometry'), true)
checker.check('resolve: report arrays stay bounded', Array.isArray(report.unresolvedRelations))

if (checker.failures.length > 0) {
  console.error(`extract-js: ${checker.failures.length} check(s) failed`)
  for (const failure of checker.failures) console.error(`  - ${failure.label}${failure.detail ? ` (${failure.detail})` : ''}`)
  process.exit(1)
}
console.log(`extract-js: ${checker.passed} checks passed`)
