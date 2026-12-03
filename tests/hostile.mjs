// Hostile-input suite: the walker and the extractors must survive files that
// break naive implementations, and must never throw out of the indexer.

import { mkdtemp, mkdir, writeFile, symlink, rm, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { createChecker } from './harness.mjs'
import { internals } from '../lib/index.js'

const checker = createChecker()
const root = await mkdtemp(join(tmpdir(), 'loom-hostile-'))
const settings = { maxFiles: 500, maxNodes: 20000, maxFileSizeKb: 512, includeHidden: false, indexTests: true, excludes: ['**/node_modules/**'] }

async function put(rel, contents) {
  const target = join(root, rel)
  await mkdir(dirname(target), { recursive: true })
  await writeFile(target, contents)
  return rel
}

try {
  await put('deep/' + 'a/'.repeat(25) + 'leaf.js', 'export function deepLeaf() { return 1 }\n')
  await put('unicode/日本語-🎋.js', 'export function unicodeName() { return 2 }\n')
  await put('crlf/windows.js', 'export class Windows {\r\n  method() {\r\n    return 3\r\n  }\r\n}\r\n')
  await put('empty.js', '')
  await put('binary.bin', Buffer.from([0x00, 0x01, 0x02, 0xff, 0xfe, 0x00]))
  await put('unterminated.js', 'export class Half {\n  method() {\n')
  await put('minified/bundle.min.js', 'var a=1;'.repeat(400000))
  await put('huge/plain.js', 'export const big = 1\n' + '// filler\n'.repeat(120000))
  await put('strange/quote.js', "export const quote = 'unterminated\nall good }\n")
  await put('readme.md', '# Hostile\n\n## Section\n')

  // Beyond the walker's depth cap the tree is reported, not followed forever.
  await put('bottomless/' + 'b/'.repeat(40) + 'tooDeep.js', 'export const tooDeep = 1\n')

  // A symlink loop and a symlink that escapes the root.
  try {
    await symlink(root, join(root, 'loop'), 'dir')
    await symlink(process.env.SystemRoot ?? '/', join(root, 'escape'), 'dir')
  } catch {
    // creating symlinks can need privileges; the walker still must cope with none
  }

  const walk = await internals.walkRepository({ root, settings })
  const rels = walk.files.map((file) => file.rel)

  checker.check('walker returned files', rels.length > 0, String(rels.length))
  checker.check('walker did not follow the symlink loop', rels.every((rel) => !rel.startsWith('loop/')), rels.slice(0, 5).join(','))
  checker.check('walker did not leave the root through the escape link', rels.every((rel) => !rel.startsWith('escape/')), rels.slice(0, 5).join(','))
  checker.check('deep leaf was found', rels.some((rel) => rel.endsWith('leaf.js')))
  checker.check('beyond-cap nesting was not followed', rels.every((rel) => !rel.includes('tooDeep.js')), rels.filter((rel) => rel.includes('tooDeep')).join(','))
  checker.check('unicode path was found', rels.some((rel) => rel.includes('日本語-🎋')), rels.filter((rel) => rel.includes('日本語')).join(','))
  checker.check('oversized minified bundle was skipped', rels.every((rel) => !rel.includes('bundle.min.js')))
  checker.check('oversized plain file was skipped', rels.every((rel) => !rel.includes('huge/plain.js')))
  checker.check('skips are explained', walk.skipped.length >= 2, JSON.stringify(walk.skipped.slice(0, 3)))

  // Every extractor must return a well-formed shape, never throw.
  const extracts = new Map()
  let failures = 0
  for (const file of walk.files) {
    const text = await (await import('node:fs/promises')).readFile(file.abs, 'utf8').catch(() => undefined)
    if (text === undefined) continue
    const extract = internals.extractSource(text, file.rel, file.language)
    if (!Array.isArray(extract.symbols) || !Array.isArray(extract.imports) || !Array.isArray(extract.calls) || !Array.isArray(extract.relations)) failures += 1
    if (extract.error !== undefined) failures += 1
    extracts.set(file.rel, extract)
  }
  checker.equal('no extractor failed or returned a bad shape', failures, 0)
  checker.check('binary file yields no symbols', (extracts.get('binary.bin')?.symbols.length ?? 0) === 0)
  checker.check('empty file yields no symbols', (extracts.get('empty.js')?.symbols.length ?? 0) === 0)

  const built = internals.buildGraph({ project: { id: 'hostile', name: 'hostile', root }, files: walk.files, directories: walk.directories, extracts, settings })
  checker.check('graph built from hostile input', built.graph.nodes.size > 0, String(built.graph.nodes.size))
  checker.check('CRLF file still yielded its class', [...built.graph.nodes.values()].some((node) => node.name === 'Windows'))
  checker.check('unterminated class did not hang the parser', [...built.graph.nodes.values()].some((node) => node.name === 'Half'))
  const half = [...built.graph.nodes.values()].find((node) => node.name === 'Half')
  checker.check('unterminated class has a start line', half !== undefined && half.line >= 1, JSON.stringify(half?.line))

  // Graph payloads must refuse hostile shapes instead of corrupting indexes.
  const throws = (work) => {
    try {
      work()
      return false
    } catch {
      return true
    }
  }
  checker.check('fromJSON refuses a non-object', throws(() => internals.LoomGraph.fromJSON(42)))
  checker.check('fromJSON refuses a payload without nodes', throws(() => internals.LoomGraph.fromJSON({ edges: [] })))
  checker.check('addNode refuses an empty id', new internals.LoomGraph('h').addNode({ id: '', label: 'Function', name: 'x' }) === undefined)

  // Path traversal through the reference resolver must not read outside root.
  const traversal = await internals.getCodeSnippet(built.graph, root, '../etc/passwd', { context: 1 })
  checker.check('snippet refuses traversal', traversal === undefined)

  const listing = await readdir(root)
  checker.check('the fixture tree survived the run', listing.includes('unicode'), listing.join(','))

  // --- the directory listing, against a hostile filesystem ------------------
  //
  // The picker's route is the one surface that takes a path straight from the
  // user, so it gets the same treatment as the walker: names that break naive
  // string handling, a folder far past the cap, and a link that points at
  // itself.
  {
    const wide = join(root, 'wide')
    await mkdir(wide, { recursive: true })
    for (let index = 0; index < 1200; index += 1) await mkdir(join(wide, `d${String(index).padStart(4, '0')}`))
    const odd = join(root, 'odd')
    await mkdir(odd, { recursive: true })
    for (const name of ['日本語', '🎋-emoji', 'with space', 'quote"inside', "apos'trophe", 'semi;colon', 'dash-dash', '..dots', '.hidden', 'a'.repeat(200)]) {
      await mkdir(join(odd, name)).catch(() => undefined)
    }

    const list = (requested, options = {}) => internals.listDirectory(requested, { storeHome: join(root, 'no-store'), ...options })

    const capped = await list(wide)
    checker.equal('a huge folder is capped at the list limit', capped.entries.length, 300)
    checker.equal('the cap still reports the real total', capped.total, 1200)
    checker.check('the cap is announced', capped.truncated === true)
    checker.check('the capped reply stays small', JSON.stringify(capped).length < 64 * 1024, `${JSON.stringify(capped).length} bytes`)

    const oddListing = await list(odd)
    checker.check('odd names are all listed', oddListing.folders >= 9, `${oddListing.folders} folders`)
    checker.check('a 200-character name survives', oddListing.entries.some((entry) => entry.name.length === 200))
    checker.check('an emoji name survives', oddListing.entries.some((entry) => entry.name === '🎋-emoji'))
    checker.check('dot-folders sort last', oddListing.entries[oddListing.entries.length - 1].name === '.hidden', oddListing.entries.map((entry) => entry.name).join(','))

    checker.equal('a NUL byte in the path is refused', (await list(`${odd}\u0000x`)).code, 'invalid_path')
    checker.equal('a relative path is refused', (await list('odd')).code, 'relative_path')
    checker.equal('an over-long path is refused', (await list(join(root, 'x'.repeat(4200)))).code, 'path_too_long')
    checker.equal('a file is not a folder', (await list(join(root, 'readme.md'))).code, 'not_a_directory')
    checker.equal('a missing folder is named', (await list(join(root, 'nope'))).code, 'missing_path')
    checker.equal('a regex in the filter is literal', (await list(odd, { query: '.*' })).total, 0)
    checker.equal('the filter is case-insensitive', (await list(odd, { query: 'EMOJI' })).total, 1)
    checker.equal('limit 0 still returns one row', (await list(wide, { limit: '0' })).entries.length, 1)
    checker.equal('a nonsense limit falls back to the default', (await list(wide, { limit: 'abc' })).entries.length, 300)

    // A junction pointing at its own parent is inside the folder, so a guard
    // that only asks "is the target inside?" would keep it and the picker would
    // offer a folder that leads nowhere new. The listing compares the target's
    // canonical form with the folder's own and skips it, counting the skip so
    // the reply can explain the missing row. This is a regression guard: the
    // entry must stay gone.
    let looped = false
    const loopedDir = join(root, 'looped')
    await mkdir(join(loopedDir, 'real'), { recursive: true })
    try {
      await symlink(loopedDir, join(loopedDir, 'self'), 'junction')
      looped = true
    } catch {
      looped = false
    }
    if (looped) {
      const selfListing = await list(loopedDir)
      checker.check('a self-junction is skipped, not offered as a folder', selfListing.entries.every((entry) => entry.name !== 'self'), selfListing.entries.map((entry) => entry.name).join(','))
      checker.equal('a self-junction is counted as skipped', selfListing.skipped, 1)
      checker.check('the real folder beside the loop is still listed', selfListing.entries.some((entry) => entry.name === 'real'), selfListing.entries.map((entry) => entry.name).join(','))
      const deep = await list(join(loopedDir, 'self', 'self', 'self'))
      checker.equal('a self-junction resolves back to the same folder', deep.path, loopedDir)
    }
  }
} finally {
  await rm(root, { recursive: true, force: true })
}

if (checker.failures.length > 0) {
  console.error('hostile: failures:')
  for (const failure of checker.failures) console.error(' - ' + JSON.stringify(failure))
  process.exit(1)
}
console.log(`hostile: ${checker.passed} checks passed`)

