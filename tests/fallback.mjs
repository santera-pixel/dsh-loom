// Fallback suite: what Loom does with a construct no profile recognises, and
// with a language that has no extractor at all.
//
// Both cases used to be silent: an unknown declaration was dropped, and a file
// in an unsupported language was skipped before it was ever read. The card asks
// for an edge either way, so this suite drives a real index run through the
// route and reads the graph back the way the panel does.

import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createFakeCtx, callRoute, createChecker, waitFor } from './harness.mjs'

const checker = createChecker()
const base = await mkdtemp(join(tmpdir(), 'loom-fallback-'))
const home = await mkdtemp(join(tmpdir(), 'loom-fallback-home-'))
process.env.DSH_HOME = home
process.env.DSH_LOOM_VERSION = 'test'

const root = join(base, 'fallback-fixture')

async function put(rel, contents) {
  const target = join(root, rel)
  await mkdir(dirname(target), { recursive: true })
  await writeFile(target, contents, 'utf8')
}

// A python module constant and a type alias: neither is a class or a def, so
// the python profile has no rule for them.
await put('src/app.py', [
  'MAX_RETRIES = 3',
  'type Handler = object',
  '',
  'def run():',
  '    return MAX_RETRIES',
  '',
].join('\n'))

// The known constructs, so the suite can prove the fallback added nothing here.
await put('src/known.py', [
  'class Widget:',
  '    def render(self):',
  '        return 1',
  '',
].join('\n'))

// Shell has no extractor. It names two real declarations and one that does not exist.
await put('scripts/deploy.sh', [
  '#!/bin/sh',
  'set -eu',
  'Widget',
  'render',
  'nonexistent_symbol',
  'Widget',
  'Deploy',
  '',
].join('\n'))

// A markdown heading named like a word the script uses. A script saying
// "Deploy" is not referring to a documentation heading, so no edge may appear.
await put('docs/guide.md', ['# Guide', '', '## Deploy', '', 'Run the script.', ''].join('\n'))

// An extension the walker cannot name at all.
await put('misc/thing.zzz', 'Widget\nrender\n')

// More distinct identifiers than the per-file cap allows.
const capped = []
for (let index = 0; index < 260; index += 1) capped.push(`sym_${String(index).padStart(3, '0')}`)
await put('scripts/wide.sh', capped.join('\n') + '\n')

const fake = createFakeCtx()
const host = await import('../lib/index.js')
host.apply(fake.ctx)
const route = fake.route()
const post = (url, body) => callRoute(route.handler, { method: 'POST', url, body })
const get = (url) => callRoute(route.handler, { method: 'GET', url })

try {
  // The fake request emits its body on nextTick, so the first call is a GET.
  await get('/dsh-loom/health')

  const accepted = await post('/dsh-loom/projects/index', { root })
  checker.equal('index: the fixture is accepted', accepted.status, 202)
  const projectId = accepted.json.project?.id ?? ''

  const done = await waitFor(async () => {
    const status = await get(`/dsh-loom/projects/${encodeURIComponent(projectId)}`)
    return status.json.run !== null && ['done', 'failed', 'cancelled'].includes(status.json.run.phase) ? status.json : undefined
  })
  checker.equal('index: the run finishes', done.run.phase, 'done')

  const report = done.run.report ?? {}
  const graph = (await get(`/dsh-loom/projects/${encodeURIComponent(projectId)}/graph?limit=20000`)).json
  const nodes = graph.nodes ?? []
  const edges = graph.edges ?? []
  const nodeById = new Map(nodes.map((node) => [node.id, node]))
  const fileNode = (rel) => nodes.find((node) => node.label === 'File' && node.file === rel)
  const mentionsFrom = (rel) => {
    const file = fileNode(rel)
    if (file === undefined) return []
    return edges.filter((edge) => edge.type === 'MENTIONS' && edge.from === file.id)
  }

  // ------------------------------------------------- unknown construct -> DEFINES
  const constant = nodes.find((node) => node.name === 'MAX_RETRIES')
  checker.check('defines: a module constant becomes a node', constant !== undefined, JSON.stringify(nodes.map((node) => node.name)))
  checker.equal('defines: the constant is labelled Constant', constant?.label, 'Constant')
  const alias = nodes.find((node) => node.name === 'Handler')
  checker.check('defines: a type alias becomes a node', alias !== undefined)
  checker.equal('defines: the alias is labelled Type', alias?.label, 'Type')

  const appFile = fileNode('src/app.py')
  checker.check('defines: the python file has a File node', appFile !== undefined)
  const appDefines = edges.filter((edge) => edge.type === 'DEFINES' && edge.from === appFile?.id)
  checker.check('defines: the constant hangs off the File node', appDefines.some((edge) => edge.to === constant?.id))
  checker.check('defines: the alias hangs off the File node', appDefines.some((edge) => edge.to === alias?.id))

  // ------------------------------------------------- known constructs unchanged
  const knownSymbols = nodes.filter((node) => node.file === 'src/known.py' && node.label !== 'File')
  checker.equal('known: the python file still declares exactly two symbols', knownSymbols.length, 2)
  const widget = nodes.find((node) => node.name === 'Widget')
  const render = nodes.find((node) => node.name === 'render')
  checker.equal('known: the class keeps its label', widget?.label, 'Class')
  checker.equal('known: the method keeps its label', render?.label, 'Method')
  const knownFile = fileNode('src/known.py')
  checker.check(
    'known: the class is still defined by its file',
    edges.some((edge) => edge.type === 'DEFINES' && edge.from === knownFile?.id && edge.to === widget?.id),
  )
  checker.check(
    'known: the method is still defined by its class',
    edges.some((edge) => edge.type === 'DEFINES_METHOD' && edge.from === widget?.id && edge.to === render?.id),
  )

  // ------------------------------------------------- unsupported language -> MENTIONS
  const shellMentions = mentionsFrom('scripts/deploy.sh')
  checker.check('mentions: the shell file contributes edges', shellMentions.length > 0, `${shellMentions.length} edge(s)`)
  checker.check('mentions: a mention reaches the class it names', shellMentions.some((edge) => edge.to === widget?.id))
  checker.check('mentions: a mention reaches the method it names', shellMentions.some((edge) => edge.to === render?.id))
  checker.equal(
    'mentions: a name that is not a node is never invented',
    nodes.some((node) => node.name === 'nonexistent_symbol'),
    false,
  )
  checker.equal(
    'mentions: no edge points at the missing name',
    shellMentions.some((edge) => nodeById.get(edge.to)?.name === 'nonexistent_symbol'),
    false,
  )
  const shellTargets = shellMentions.map((edge) => edge.to)
  checker.equal('mentions: a repeated identifier is one edge', new Set(shellTargets).size, shellTargets.length)
  checker.check('mentions: no mention is a self-edge', shellMentions.every((edge) => edge.from !== edge.to))
  // A real 2,150-file index produced `LICENSE -> Files [Section]` and
  // `*.ps1 -> Files [Section]` before this guard: a word in a script is not a
  // reference to a documentation heading.
  const sectionNode = nodes.find((node) => node.label === 'Section' && node.name === 'Deploy')
  checker.check('mentions: the markdown heading exists as a Section', sectionNode !== undefined)
  checker.equal(
    'mentions: a script word never links to a documentation heading',
    shellMentions.some((edge) => edge.to === sectionNode?.id),
    false,
  )

  const unknownFile = fileNode('misc/thing.zzz')
  checker.check('mentions: an unnamed extension still gets a File node', unknownFile !== undefined)
  // `unknown` is the walker's catch-all (LICENSE, .map, .log, .uplugin). A real
  // index of a 2,150-file repo produced `LICENSE -> Files [Section]` from it, so
  // the pass requires a named language and this file must stay edge-free.
  checker.equal('mentions: an unnamed extension contributes no edges', mentionsFrom('misc/thing.zzz').length, 0)
  checker.equal(
    'mentions: an unnamed extension stays symbol-free',
    nodes.filter((node) => node.file === 'misc/thing.zzz' && node.label !== 'File').length,
    0,
  )

  // ------------------------------------------------- cap is bounded and visible
  checker.equal('cap: the wide file stops at the per-file ceiling', mentionsFrom('scripts/wide.sh').length <= 200, true)
  checker.check('cap: the run report counts the capped files', report.mentionsCapped >= 1, JSON.stringify(report))
  checker.check('cap: the run report counts the resolved mentions', report.mentions > 0, JSON.stringify(report))
  checker.check(
    'cap: the cap is stated in the run warnings',
    (done.run.warnings ?? []).some((warning) => warning.includes('mention cap')),
    JSON.stringify(done.run.warnings),
  )
  checker.check(
    'cap: the cap is persisted with the project',
    (done.project.warnings ?? []).some((warning) => warning.includes('mention cap')),
    JSON.stringify(done.project.warnings),
  )

  // ------------------------------------------------- no dangling or duplicate edges
  const dangling = edges.filter((edge) => nodeById.get(edge.from) === undefined || nodeById.get(edge.to) === undefined)
  checker.equal('graph: every edge has both endpoints', dangling.length, 0)
  const edgeIds = edges.map((edge) => edge.id)
  checker.equal('graph: no edge is stored twice', new Set(edgeIds).size, edgeIds.length)
} finally {
  await rm(base, { recursive: true, force: true })
  await rm(home, { recursive: true, force: true })
}

console.log(`fallback: ${checker.passed} checks passed`)
if (checker.failures.length > 0) {
  for (const failure of checker.failures) console.error(`  FAIL ${failure.label}${failure.detail ? `, ${failure.detail}` : ''}`)
  process.exit(1)
}
