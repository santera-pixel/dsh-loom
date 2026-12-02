// Query-engine suite: ranking, fuzzy spelling, filters, snippets, text search,
// outlines and relations.
//
// The graph fixtures are built by hand (no indexer) so each check isolates one
// ranking rule. The disk fixtures live in a throwaway directory and every read
// goes through the temporary DSH_HOME, so a failure can never touch real data.

import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createChecker } from './harness.mjs'

const PROJECT = 'demo'

const WIZARD_SOURCE = [
  'export class Wizard {',
  '  constructor() {',
  '    this.spells = []',
  '  }',
  '',
  '  cast(spell) {',
  '    return helper(spell)',
  '  }',
  '}',
  '',
  'export function castAll(list) {',
  '  return list.map((spell) => helper(spell))',
  '}',
]

const UTIL_SOURCE = [
  'export function helper(value) {',
  '  // TODO(fix): see util.js and utilXjs',
  '  return value * 2 // TODO again',
  '}',
]

/** Node helper: every fixture node gets a realistic content-derived id. */
function makeNode(graph, spec) {
  return graph.addNode({
    id: spec.id ?? null,
    label: spec.label,
    name: spec.name,
    qname: spec.qname,
    file: spec.file,
    line: spec.line,
    endLine: spec.endLine,
    parent: spec.parent,
    props: spec.props,
  })
}

/** A file node plus the id recipe the resolver would use. */
function addFile(graph, file) {
  const qname = `${PROJECT}.${file.replace(/\.[^.]+$/, '').replace(/\//g, '.')}`
  return makeNode(graph, {
    id: `${PROJECT}.file:${file}`,
    label: 'File',
    name: file.slice(file.lastIndexOf('/') + 1),
    qname,
    file,
    line: 0,
    props: { language: 'javascript' },
  })
}

/**
 * The main fixture:
 *
 *   src/wizard.js        Wizard.cast (method, not exported) + castAll (function)
 *   src/util.js          helper + literal `projcard` + `popular` (3 callers)
 *   src/cards/…          ProjectCard (class) + cardBuilder (function, doc mention)
 *   tests/wizard.test.js cast (function, same name as the method)
 *   src/a.js, src/b.js   sum method vs sum function (kind tie-break)
 *   other.js             popular with no callers (popularity tie-break)
 */
function buildFixtureGraph() {
  const graph = new internals.LoomGraph({ id: PROJECT, name: 'Demo', root: '/demo' })
  const wizardFile = addFile(graph, 'src/wizard.js')
  const utilFile = addFile(graph, 'src/util.js')
  const cardFile = addFile(graph, 'src/cards/ProjectCard.js')
  const testFile = addFile(graph, 'tests/wizard.test.js')
  const otherFile = addFile(graph, 'src/other.js')
  addFile(graph, 'src/a.js')
  addFile(graph, 'src/b.js')
  addFile(graph, 'long.txt')
  addFile(graph, 'bin/blob.bin')

  const wizard = makeNode(graph, {
    id: 'demo.class:wizard',
    label: 'Class',
    name: 'Wizard',
    qname: 'demo.src.wizard.Wizard',
    file: 'src/wizard.js',
    line: 1,
    endLine: 9,
    parent: wizardFile.id,
    props: { exported: true, signature: 'class Wizard' },
  })
  const cast = makeNode(graph, {
    id: 'demo.method:cast',
    label: 'Method',
    name: 'cast',
    qname: 'demo.src.wizard.Wizard.cast',
    file: 'src/wizard.js',
    line: 6,
    endLine: 8,
    parent: wizard.id,
    props: { signature: 'cast(spell)', exported: false },
  })
  const castAll = makeNode(graph, {
    id: 'demo.function:castall',
    label: 'Function',
    name: 'castAll',
    qname: 'demo.src.wizard.castAll',
    file: 'src/wizard.js',
    line: 11,
    endLine: 13,
    parent: wizardFile.id,
    props: { exported: true, signature: 'castAll(list)', doc: 'Casts every spell in the list' },
  })
  const helper = makeNode(graph, {
    id: 'demo.function:helper',
    label: 'Function',
    name: 'helper',
    qname: 'demo.src.util.helper',
    file: 'src/util.js',
    line: 1,
    endLine: 4,
    parent: utilFile.id,
    props: { exported: true, signature: 'helper(value)' },
  })
  const projectCard = makeNode(graph, {
    id: 'demo.class:projectcard',
    label: 'Class',
    name: 'ProjectCard',
    qname: 'demo.src.cards.ProjectCard.ProjectCard',
    file: 'src/cards/ProjectCard.js',
    line: 1,
    endLine: 5,
    parent: cardFile.id,
    props: { exported: true, signature: 'class ProjectCard' },
  })
  makeNode(graph, {
    id: 'demo.function:cardbuilder',
    label: 'Function',
    name: 'cardBuilder',
    qname: 'demo.src.cards.cardBuilder',
    file: 'src/cards/card-builder.js',
    line: 1,
    endLine: 3,
    props: { doc: 'Wraps ProjectCard for rendering' },
  })
  const testCast = makeNode(graph, {
    id: 'demo.function:testcast',
    label: 'Function',
    name: 'cast',
    qname: 'demo.tests.wizard_test.cast',
    file: 'tests/wizard.test.js',
    line: 3,
    endLine: 5,
    parent: testFile.id,
    props: { exported: false, signature: 'cast()' },
  })
  const literalProjCard = makeNode(graph, {
    id: 'demo.function:projcard',
    label: 'Function',
    name: 'projcard',
    qname: 'demo.src.util.projcard',
    file: 'src/util.js',
    line: 6,
    endLine: 8,
    parent: utilFile.id,
    props: { signature: 'projcard()' },
  })
  const popularA = makeNode(graph, {
    id: 'demo.function:populara',
    label: 'Function',
    name: 'popular',
    qname: 'demo.src.util.popular',
    file: 'src/util.js',
    line: 10,
    endLine: 12,
    parent: utilFile.id,
    props: {},
  })
  const popularB = makeNode(graph, {
    id: 'demo.function:popularb',
    label: 'Function',
    name: 'popular',
    qname: 'demo.src.other.popular',
    file: 'src/other.js',
    line: 1,
    endLine: 3,
    parent: otherFile.id,
    props: {},
  })
  makeNode(graph, {
    id: 'demo.method:sum',
    label: 'Method',
    name: 'sum',
    qname: 'demo.src.a.Summer.sum',
    file: 'src/a.js',
    line: 2,
    endLine: 4,
    props: { exported: true },
  })
  makeNode(graph, {
    id: 'demo.function:sum',
    label: 'Function',
    name: 'sum',
    qname: 'demo.src.b.sum',
    file: 'src/b.js',
    line: 1,
    endLine: 3,
    props: { exported: true },
  })

  // Neutral consumers exist only so `popular` has three callers without
  // changing the edge shape of any symbol the other checks inspect.
  const consumers = ['one', 'two', 'three'].map((suffix, index) =>
    makeNode(graph, {
      id: `demo.function:consumer-${suffix}`,
      label: 'Function',
      name: `consumer${suffix}`,
      qname: `demo.src.other.consumer${suffix}`,
      file: 'src/other.js',
      line: 5 + index,
      endLine: 6 + index,
      props: {},
    }),
  )

  // Nodes whose file is hostile or unreadable; they exist only to prove the
  // snippet/reader refuses them instead of throwing.
  makeNode(graph, { id: 'demo.var:passwd', label: 'Variable', name: 'passwd', qname: 'demo.escape.passwd', file: '../etc/passwd', line: 1, props: {} })
  makeNode(graph, { id: 'demo.image:blob', label: 'Image', name: 'blob.bin', qname: 'demo.bin.blob', file: 'bin/blob.bin', line: 1, props: {} })
  makeNode(graph, { id: 'demo.var:missing', label: 'Variable', name: 'missing', qname: 'demo.missing', file: 'src/missing.js', line: 1, props: {} })
  makeNode(graph, { id: 'demo.project', label: 'Project', name: 'Demo', qname: 'demo', file: '', line: 0, props: {} })

  graph.addEdge({ type: 'CALLS', from: castAll.id, to: cast.id, line: 12 })
  graph.addEdge({ type: 'CALLS', from: cast.id, to: helper.id, line: 7 })
  for (const consumer of consumers) graph.addEdge({ type: 'USAGE', from: consumer.id, to: popularA.id })

  return { graph, wizard, cast, castAll, helper, projectCard, testCast, literalProjCard, popularA, popularB }
}

/** First result of a search, or undefined. */
function first(result) {
  return result.results.length > 0 ? result.results[0].node : undefined
}

/** Index of the first result with this name, or -1. */
function indexOfName(result, name) {
  return result.results.findIndex((entry) => entry.node.name === name)
}

let internals

async function main() {
  const checker = createChecker()
  const tempHome = await mkdtemp(join(tmpdir(), 'loom-query-home-'))
  const root = await mkdtemp(join(tmpdir(), 'loom-query-repo-'))
  process.env.DSH_HOME = tempHome

  const host = await import('../lib/index.js')
  internals = host.internals

  await mkdir(join(root, 'src', 'cards'), { recursive: true })
  await mkdir(join(root, 'tests'), { recursive: true })
  await mkdir(join(root, 'bin'), { recursive: true })
  await writeFile(join(root, 'src', 'wizard.js'), WIZARD_SOURCE.join('\n'))
  await writeFile(join(root, 'src', 'util.js'), UTIL_SOURCE.join('\n'))
  await writeFile(join(root, 'src', 'cards', 'ProjectCard.js'), 'export class ProjectCard {}\n')
  await writeFile(join(root, 'tests', 'wizard.test.js'), "import { castAll } from '../src/wizard.js'\ntest('cast', () => {\n  castAll([])\n})\n")
  await writeFile(join(root, 'src', 'a.js'), 'export class Summer {\n  sum(a) {\n    return a\n  }\n}\n')
  await writeFile(join(root, 'src', 'b.js'), 'export function sum(a) {\n  return a\n}\n')
  await writeFile(join(root, 'src', 'other.js'), 'export function popular() {\n  return 1\n}\n')
  await writeFile(join(root, 'long.txt'), `TODO ${'x'.repeat(400)}\n`)
  await writeFile(join(root, 'bin', 'blob.bin'), Buffer.from([0x00, 0x01, 0x02, 0xff]))

  const fixture = buildFixtureGraph()
  const { graph, cast, castAll, helper, projectCard, popularA, popularB } = fixture
  const snapshot = JSON.stringify(graph.toJSON())

  try {
    // --- ranking ---------------------------------------------------------------
    const castSearch = internals.searchGraph(graph, { query: 'cast' })
    checker.check('exact name ranks above substring', indexOfName(castSearch, 'cast') !== -1 && indexOfName(castSearch, 'cast') < indexOfName(castSearch, 'castAll'), castSearch.results.map((entry) => entry.node.name).join(','))
    checker.equal('test-file symbol loses the tie', castSearch.results[0].node.file, 'src/wizard.js')
    checker.check('why is non-empty', castSearch.results[0].why.length > 0 && typeof castSearch.results[0].why[0] === 'string', JSON.stringify(castSearch.results[0].why))
    checker.check('took is a number', typeof castSearch.took === 'number' && castSearch.took >= 0, String(castSearch.took))
    checker.check('terms are lowercased', castSearch.terms.includes('cast'), castSearch.terms.join(','))
    checker.equal('small graph is not truncated', castSearch.truncated, false)
    checker.equal('every node is scanned', castSearch.scanned, graph.stats().nodes)

    const phrase = internals.searchGraph(graph, { query: 'ProjectCard' })
    checker.equal('phrase-exact class wins', first(phrase).name, 'ProjectCard')
    checker.check('doc-only match ranks below', indexOfName(phrase, 'cardBuilder') > 0, phrase.results.map((entry) => entry.node.name).join(','))
    checker.check('doc mention is scored', phrase.results.some((entry) => entry.node.name === 'cardBuilder'), 'cardBuilder missing')

    const rankedTwice = internals.searchGraph(graph, { query: 'cast' })
    checker.equal(
      'order is deterministic',
      castSearch.results.map((entry) => entry.node.id).join('|'),
      rankedTwice.results.map((entry) => entry.node.id).join('|'),
    )

    // --- camel/snake fuzzy spelling -------------------------------------------
    for (const spelling of ['castall', 'cast_all', 'castAll']) {
      const fuzzy = internals.searchGraph(graph, { query: spelling })
      checker.equal(`fuzzy spelling ${spelling}`, fuzzy.results.length > 0 ? fuzzy.results[0].node.name : undefined, 'castAll')
    }
    const projcard = internals.searchGraph(graph, { query: 'projcard' })
    checker.check('literal substring outranks camel guess', indexOfName(projcard, 'projcard') !== -1 && indexOfName(projcard, 'projcard') < indexOfName(projcard, 'ProjectCard'), projcard.results.map((entry) => entry.node.name).join(','))
    checker.check('camel guess still finds ProjectCard', indexOfName(projcard, 'ProjectCard') !== -1, 'missing ProjectCard')
    const camelWhy = projcard.results.find((entry) => entry.node.name === 'ProjectCard')
    checker.check('fuzzy match explains itself', camelWhy !== undefined && camelWhy.why.some((reason) => reason.includes('camel/snake')), camelWhy ? JSON.stringify(camelWhy.why) : 'missing')

    // --- popularity and declaration tie-breaks --------------------------------
    const popular = internals.searchGraph(graph, { query: 'popular' })
    checker.equal('popular symbol first', first(popular).id, popularA.id)
    checker.check('popularity reason names callers', popular.results[0].why.some((reason) => reason.includes('caller')), JSON.stringify(popular.results[0].why))
    checker.check('unpopular twin still listed', popular.results.some((entry) => entry.node.id === popularB.id), 'popularB missing')
    const sums = internals.searchGraph(graph, { query: 'sum' })
    checker.equal('declaration outranks method on a tie', first(sums).label, 'Function')

    // --- filters ---------------------------------------------------------------
    const functions = internals.searchGraph(graph, { query: 'cast', labels: ['Function'] })
    checker.check('label filter keeps only functions', functions.results.length > 0 && functions.results.every((entry) => entry.node.label === 'Function'), functions.results.map((entry) => entry.node.label).join(','))
    const classes = internals.searchGraph(graph, { query: 'wizard', kinds: ['Class'] })
    checker.equal('kinds alias filters', first(classes).name, 'Wizard')
    const union = internals.searchGraph(graph, { query: 'project', labels: ['Class'], kinds: ['Function'] })
    const unionLabels = new Set(union.results.map((entry) => entry.node.label))
    checker.check('labels and kinds are a union', unionLabels.has('Class') && unionLabels.has('Function'), [...unionLabels].join(','))

    const byFile = internals.searchGraph(graph, { query: 'cast', file: 'src/wizard.js' })
    checker.check('file prefix filters', byFile.results.length === 2 && byFile.results.every((entry) => entry.node.file === 'src/wizard.js'), byFile.results.map((entry) => entry.node.file).join(','))
    const byBasename = internals.searchGraph(graph, { query: 'cast', file: 'wizard.js' })
    checker.check('bare filename matches a basename', byBasename.results.length === 2, byBasename.results.map((entry) => entry.node.file).join(','))
    const byGlob = internals.searchGraph(graph, { query: 'cast', file: 'src/*.js' })
    checker.check('glob filters paths', byGlob.results.length > 0 && byGlob.results.every((entry) => entry.node.file.startsWith('src/')), byGlob.results.map((entry) => entry.node.file).join(','))
    const testGlob = internals.searchGraph(graph, { query: 'cast', file: '**/*.test.js' })
    checker.check('test glob finds the test symbol', testGlob.results.length === 1 && testGlob.results[0].node.file === 'tests/wizard.test.js', testGlob.results.map((entry) => entry.node.file).join(','))

    const exported = internals.searchGraph(graph, { query: 'cast', exportedOnly: true })
    checker.check('exportedOnly hides private symbols', exported.results.length === 1 && exported.results[0].node.name === 'castAll', exported.results.map((entry) => entry.node.name).join(','))
    checker.check('project filter matches', internals.searchGraph(graph, { query: 'cast', project: PROJECT }).total > 0)
    checker.equal('project filter rejects', internals.searchGraph(graph, { query: 'cast', project: 'other' }).total, 0)

    // --- limits and hostile inputs --------------------------------------------
    const limited = internals.searchGraph(graph, { query: 'cast', limit: 1 })
    checker.check('limit caps results but not total', limited.results.length === 1 && limited.total >= 2, `${limited.results.length}/${limited.total}`)
    checker.equal('limit 0 is empty, not a throw', internals.searchGraph(graph, { query: 'cast', limit: 0 }).results.length, 0)
    checker.equal('empty query is empty', internals.searchGraph(graph, { query: '   ' }).total, 0)
    checker.equal('no match is empty', internals.searchGraph(graph, { query: 'zzzznotfound' }).total, 0)
    checker.equal('object without nodes is empty', internals.searchGraph({}, { query: 'cast' }).total, 0)
    checker.equal('null graph is empty', internals.searchGraph(null, { query: 'cast' }).total, 0)
    checker.equal('empty graph outline is empty', internals.outlineFile(new internals.LoomGraph({ id: 'empty' }), 'src/a.js').count, 0)
    checker.equal('null graph outline is empty', internals.outlineFile(null, 'src/a.js').count, 0)

    // --- snippets --------------------------------------------------------------
    const snippet = await internals.getCodeSnippet(graph, root, cast.qname, { context: 1 })
    checker.equal('snippet starts one line early', snippet && snippet.startLine, 5)
    checker.equal('snippet ends one line late', snippet && snippet.endLine, 9)
    checker.check('snippet contains the declaration', snippet !== undefined && snippet.text.includes('cast(spell)'), snippet ? snippet.text.slice(0, 40) : 'undefined')
    checker.check('snippet does not include the class header', snippet !== undefined && !snippet.text.includes('export class Wizard'), snippet ? snippet.text.slice(0, 40) : 'undefined')
    const clamped = await internals.getCodeSnippet(graph, root, helper.qname, { context: 999 })
    checker.check('context is clamped', clamped !== undefined && clamped.startLine === 1 && clamped.endLine === 4, clamped ? `${clamped.startLine}-${clamped.endLine}` : 'undefined')
    const escaped = await internals.getCodeSnippet(graph, root, 'demo.escape.passwd', {})
    checker.equal('file escaping root is refused', escaped, undefined)
    const binary = await internals.getCodeSnippet(graph, root, 'demo.bin.blob', {})
    checker.equal('binary file is refused', binary, undefined)
    const missing = await internals.getCodeSnippet(graph, root, 'demo.missing', {})
    checker.equal('missing file is refused', missing, undefined)
    const noFile = await internals.getCodeSnippet(graph, root, 'demo', {})
    checker.equal('node without a file is refused', noFile, undefined)
    checker.equal('unknown reference is undefined', await internals.getCodeSnippet(graph, root, 'nope:nothing', {}), undefined)
    const truncated = await internals.getCodeSnippet(graph, root, cast.qname, { context: 1, maxBytes: 20 })
    checker.check('maxBytes truncates', truncated !== undefined && truncated.truncated === true && Buffer.byteLength(truncated.text, 'utf8') <= 20, truncated ? String(Buffer.byteLength(truncated.text, 'utf8')) : 'undefined')

    // --- searchCode ------------------------------------------------------------
    const literalDot = await internals.searchCode(graph, root, { pattern: 'util.js', glob: 'src/util.js' })
    checker.check('literal pattern escapes dots', literalDot.matches.length === 1, `${literalDot.matches.length} matches`)
    checker.equal('literal pattern line', literalDot.matches[0].line, 2)
    const regexDot = await internals.searchCode(graph, root, { pattern: 'T.DO', regex: true, glob: 'src/util.js' })
    checker.equal('regex mode uses the raw pattern', regexDot.matches.length, 2)
    const insensitive = await internals.searchCode(graph, root, { pattern: 'todo', glob: 'src/util.js' })
    checker.equal('search is case-insensitive by default', insensitive.matches.length, 2)
    const sensitive = await internals.searchCode(graph, root, { pattern: 'todo', caseSensitive: true, glob: 'src/util.js' })
    checker.equal('caseSensitive disables folding', sensitive.matches.length, 0)
    const withContext = await internals.searchCode(graph, root, { pattern: 'TODO', glob: 'src/util.js', contextLines: 1 })
    checker.check('contextLines adds before/after', withContext.matches.length > 0 && withContext.matches[0].before.length === 1 && withContext.matches[0].after.length === 1, JSON.stringify(withContext.matches[0]))
    checker.check('before contains the previous line', withContext.matches[0].before[0].includes('export function helper'), withContext.matches[0].before[0])
    const capped = await internals.searchCode(graph, root, { pattern: 'TODO', glob: 'src/util.js', limit: 1 })
    checker.equal('limit is hard', capped.matches.length, 1)
    const wizardLine = await internals.searchCode(graph, root, { pattern: 'export class Wizard', glob: 'src/wizard.js' })
    checker.equal('line numbers are 1-based', wizardLine.matches[0].line, 1)
    const scoped = await internals.searchCode(graph, root, { pattern: 'cast', glob: 'src/*.js' })
    checker.check('glob restricts scanned files', scoped.matches.length > 0 && scoped.matches.every((match) => match.file.startsWith('src/')), scoped.matches.map((match) => match.file).join(','))
    const longLine = await internals.searchCode(graph, root, { pattern: 'TODO', glob: 'long.txt' })
    checker.check('match text is trimmed to 240', longLine.matches.length === 1 && longLine.matches[0].text.length <= 240, longLine.matches.length === 1 ? String(longLine.matches[0].text.length) : 'no match')
    const skipBinary = await internals.searchCode(graph, root, { pattern: 'helper' })
    checker.check('binary and escaping files are skipped', skipBinary.skipped >= 2 && skipBinary.matches.length > 0, `skipped=${skipBinary.skipped}`)
    checker.equal('empty pattern is a no-op', (await internals.searchCode(graph, root, { pattern: '' })).matches.length, 0)
    checker.equal('graph without files is empty', (await internals.searchCode({}, root, { pattern: 'x' })).matches.length, 0)
    let invalidMessage = ''
    try {
      await internals.searchCode(graph, root, { pattern: '(', regex: true })
    } catch (error) {
      invalidMessage = String(error && error.message)
    }
    checker.check('invalid regex throws', invalidMessage.startsWith('invalid pattern:'), invalidMessage)

    // --- searchCode paging -----------------------------------------------------
    // `cast` appears in several files, so a limit of 1 leaves more behind.
    const pageOne = await internals.searchCode(graph, root, { pattern: 'cast', glob: 'src/*.js', limit: 1 })
    checker.equal('page one returns the limit', pageOne.matches.length, 1)
    checker.equal('page one starts at offset 0', pageOne.offset, 0)
    checker.check('page one reports more matches follow', pageOne.truncated === true && pageOne.nextOffset === 1, `truncated=${pageOne.truncated} next=${pageOne.nextOffset}`)
    const pageTwo = await internals.searchCode(graph, root, { pattern: 'cast', glob: 'src/*.js', limit: 1, offset: pageOne.nextOffset })
    checker.equal('page two returns the limit', pageTwo.matches.length, 1)
    checker.equal('page two starts where page one stopped', pageTwo.offset, 1)
    checker.check('pages do not overlap', pageTwo.matches[0].file !== pageOne.matches[0].file || pageTwo.matches[0].line !== pageOne.matches[0].line, `${pageOne.matches[0].file}:${pageOne.matches[0].line} vs ${pageTwo.matches[0].file}:${pageTwo.matches[0].line}`)
    const allAtOnce = await internals.searchCode(graph, root, { pattern: 'cast', glob: 'src/*.js', limit: 500 })
    checker.check('paging reconstructs the full result set', allAtOnce.matches.length >= 2 && allAtOnce.matches[0].file === pageOne.matches[0].file && allAtOnce.matches[1].file === pageTwo.matches[0].file, `${allAtOnce.matches.length} total`)
    checker.check('the last page is not truncated', allAtOnce.truncated === false && allAtOnce.nextOffset === null, `truncated=${allAtOnce.truncated} next=${allAtOnce.nextOffset}`)
    const pastEnd = await internals.searchCode(graph, root, { pattern: 'cast', glob: 'src/*.js', limit: 5, offset: 500 })
    checker.check('an offset past the end is empty, not an error', pastEnd.matches.length === 0 && pastEnd.truncated === false, `${pastEnd.matches.length} matches`)
    const exactFit = await internals.searchCode(graph, root, { pattern: 'cast', glob: 'src/*.js', limit: allAtOnce.matches.length })
    checker.check('a page that exactly fits is not truncated', exactFit.truncated === false && exactFit.nextOffset === null, `truncated=${exactFit.truncated}`)

    // --- outline ---------------------------------------------------------------
    const outline = internals.outlineFile(graph, 'src/wizard.js')
    checker.equal('outline count', outline.count, 3)
    checker.equal('outline is in source order', outline.symbols.map((entry) => entry.name).join(','), 'Wizard,cast,castAll')
    checker.check('outline filters File nodes', outline.symbols.every((entry) => entry.label !== 'File' && entry.label !== 'Folder'), outline.symbols.map((entry) => entry.label).join(','))
    const castEntry = outline.symbols.find((entry) => entry.name === 'cast')
    checker.check('outline flattens scope', castEntry !== undefined && castEntry.depth === 1 && castEntry.scope.join('.') === 'Wizard', castEntry ? JSON.stringify(castEntry.scope) : 'missing')
    checker.equal('outline includes the signature', castEntry && castEntry.signature, 'cast(spell)')
    checker.equal('outline normalises separators', internals.outlineFile(graph, 'src\\wizard.js').count, 3)

    // --- relations -------------------------------------------------------------
    const relations = internals.symbolRelations(graph, cast.qname)
    checker.equal('relations resolve the node', relations && relations.node.name, 'cast')
    checker.check('callers are the calling symbols', relations.callers.length === 1 && relations.callers[0].name === 'castAll', relations.callers.map((entry) => entry.name).join(','))
    checker.check('callees are the called symbols', relations.callees.length === 1 && relations.callees[0].name === 'helper', relations.callees.map((entry) => entry.name).join(','))
    checker.check('outgoing edges carry the target node', relations.outgoing.length === 1 && relations.outgoing[0].node.name === 'helper', JSON.stringify(relations.outgoing.length))
    checker.check('incoming edges carry the source node', relations.incoming.length === 1 && relations.incoming[0].node.name === 'castAll', JSON.stringify(relations.incoming.length))
    checker.equal('unknown reference has no relations', internals.symbolRelations(graph, 'nope:nothing'), undefined)
    const lonely = internals.symbolRelations(graph, projectCard.qname)
    checker.check('symbol without edges has empty lists', lonely.callers.length === 0 && lonely.callees.length === 0 && lonely.outgoing.length === 0, JSON.stringify(lonely.callers.length))

    // The route layer can hand a shared, cached graph to several callers, so the
    // query layer must be read-only.
    checker.equal('queries do not mutate the graph', JSON.stringify(graph.toJSON()), snapshot)
  } finally {
    await rm(tempHome, { recursive: true, force: true }).catch(() => {})
    await rm(root, { recursive: true, force: true }).catch(() => {})
  }

  if (checker.failures.length > 0) {
    console.error(`\n${checker.failures.length} check(s) failed:`)
    for (const failure of checker.failures) console.error(` - ${failure.label}${failure.detail ? `: ${failure.detail}` : ''}`)
    assert.fail(`${checker.failures.length} check(s) failed`)
  }
  console.log(`query: ${checker.passed} checks passed`)
}

main().catch((error) => {
  console.error(error && error.stack ? error.stack : error)
  process.exitCode = 1
})
