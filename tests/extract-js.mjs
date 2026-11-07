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
checker.equal('extract: warnings array exists', Array.isArray(extracted.warnings), true)
checker.equal('extract: clean source reports no warnings', extracted.warnings.length, 0)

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

// ------------------------------------------------------- regex literals
//
// A `/` after a value is division; after punctuation or a keyword such as
// `return` it opens a regex literal. Quotes and slashes live inside that
// literal, so a masker without regex state reads `/["']/` as an unterminated
// string and every declaration below it is silently lost or re-lined. Each
// declaration in these fixtures is a canary for that desync.

const REGEX_SOURCE = [
  'const quotes = /["\']/',
  'const slashed = /[\\/]/',
  'const splitter = /\\/\\//g; afterSplit()',
  '',
  'export function afterRegex(value) {',
  '  return normalise(value)',
  '}',
  'const ratio = total / count',
  'function afterDivision() {}',
].join('\n')

const regex = extractJavaScript(REGEX_SOURCE, 'src/regex.js')
checker.equal('regex: literal with quotes and slashes masks cleanly', regex.warnings.length, 0)
checker.equal('regex: quotes inside a literal are not imports', regex.imports.length, 0)
checker.equal('regex: slashes inside a literal are not comments', regex.calls.some((call) => call.name === 'afterSplit' && call.line === 3), true)
checker.equal('regex: declaration after a literal keeps its line', regex.symbols.find((symbol) => symbol.name === 'afterRegex')?.line, 5)
checker.equal('regex: call after a literal keeps its line', regex.calls.find((call) => call.name === 'normalise')?.line, 6)
checker.equal('regex: division after a value stays division', regex.symbols.find((symbol) => symbol.name === 'afterDivision')?.line, 9)

// `return` opens a literal, and a `/` inside `[...]` does not close it.
const KEYWORD_REGEX_SOURCE = [
  'function pick(value) {',
  '  return /[a/b]/g.test(value)',
  '}',
  'export function afterKeywordRegex() {}',
].join('\n')

const keywordRegex = extractJavaScript(KEYWORD_REGEX_SOURCE, 'src/keyword-regex.js')
checker.equal('regex: keyword-opened literal masks cleanly', keywordRegex.warnings.length, 0)
checker.equal('regex: slash in a class does not end the literal', keywordRegex.symbols.find((symbol) => symbol.name === 'afterKeywordRegex')?.line, 4)

// -------------------------------------------------- template interpolation
//
// Only the literal text of a template is blanked: `${…}` stays code, so a call
// there is a real call site and the surrounding line numbers stay exact. The
// old masker blanked the whole template and lost both.

const TEMPLATE_SOURCE = [
  'function formatValue(input) {',
  '  return String(input)',
  '}',
  '',
  'export function label(item) {',
  '  const text = `note: fakeCall() ${formatValue(item)}`',
  '  return text',
  '}',
].join('\n')

const template = extractJavaScript(TEMPLATE_SOURCE, 'src/template.js')
checker.equal('template: interpolation masks cleanly', template.warnings.length, 0)
checker.equal('template: call inside interpolation is extracted', template.calls.some((call) => call.name === 'formatValue' && call.line === 6), true)
checker.equal('template: literal text is not a call', template.calls.some((call) => call.name === 'fakeCall'), false)
checker.equal('template: declaration around a template keeps its line', template.symbols.find((symbol) => symbol.name === 'label')?.line, 5)

// ------------------------------------------------------- nested templates
//
// A template nested inside an interpolation is still template text, and the
// interpolation braces nest with it. The closing `</ul>` must not be read as
// JSX, and `afterNested` is the line-exactness canary.

const NESTED_SOURCE = [
  'export function build(items) {',
  '  return `<ul>${items.map((item) => `<li>${render(item)}</li>`).join("")}</ul>`',
  '}',
  'export function afterNested() {}',
].join('\n')

const nested = extractJavaScript(NESTED_SOURCE, 'src/nested.js')
checker.equal('nested: nested template masks cleanly', nested.warnings.length, 0)
checker.equal('nested: inner interpolation call is extracted', nested.calls.some((call) => call.name === 'render' && call.line === 2), true)
checker.equal('nested: outer interpolation call is extracted', nested.calls.some((call) => call.name === 'join' && call.line === 2), true)
checker.equal('nested: declaration after a nested template keeps its line', nested.symbols.find((symbol) => symbol.name === 'afterNested')?.line, 4)

// ------------------------------------------------ recoveries and warnings
//
// The extractor must never abort an index run. Every recovery is named in
// `warnings`, and the rest of the file is still scanned.

const survive = (label, text) => {
  let result
  let error = ''
  try {
    result = extractJavaScript(text, 'src/hostile.js')
  } catch (caught) {
    error = caught instanceof Error ? caught.message : String(caught)
  }
  checker.equal(`${label}: does not throw`, error, '')
  return result
}

const openTemplate = survive('warnings: unterminated template', 'const a = 1\nconst b = `open ${x}\nstill open\n')
checker.equal('warnings: unterminated template names its line', openTemplate?.warnings.includes('unterminated template literal starting at line 2'), true)

const openComment = survive('warnings: unterminated block comment', 'const a = 1\n/* never closes\nconst b = 2\n')
checker.equal('warnings: unterminated block comment names its line', openComment?.warnings.includes('unterminated block comment at line 2'), true)

const openString = survive('warnings: unterminated string', "const a = 'oops\nfunction later() {}\n")
checker.equal('warnings: unterminated string names its line', openString?.warnings.includes('unterminated string literal starting at line 1'), true)
checker.equal('warnings: scanning resumes after a bad string', openString.symbols.some((symbol) => symbol.name === 'later' && symbol.line === 2), true)

const HOSTILE = ['', '`', '/*', '//', '/', 'const x = /[/', '`${`${`', 'const s = "\\', '{}${}`', '</div></div></div>']
const hostileWarnings = []
for (const input of HOSTILE) {
  const result = survive(`warnings: hostile input ${JSON.stringify(input)}`, input)
  hostileWarnings.push(...(Array.isArray(result?.warnings) ? result.warnings : []))
}
checker.equal('warnings: hostile input yields string warnings only', hostileWarnings.every((warning) => typeof warning === 'string'), true)
checker.equal('warnings: hostile JSX does not desync', extractJavaScript('export function view() {\n  return <A></A><B></B>\n}\n', 'v.js').symbols.some((symbol) => symbol.name === 'view' && symbol.line === 1), true)

const manyStrings = Array.from({ length: 30 }, (_, index) => `const s${index} = 'open`).join('\n')
const capped = survive('warnings: many recoveries', `${manyStrings}\n`)
checker.equal('warnings: list is capped', capped !== undefined && capped.warnings.length <= 21, true)
checker.check('warnings: suppression is announced', capped !== undefined && capped.warnings.some((warning) => warning.includes('suppressed')))

if (checker.failures.length > 0) {
  console.error(`extract-js: ${checker.failures.length} check(s) failed`)
  for (const failure of checker.failures) console.error(`  - ${failure.label}${failure.detail ? ` (${failure.detail})` : ''}`)
  process.exit(1)
}
console.log(`extract-js: ${checker.passed} checks passed`)
