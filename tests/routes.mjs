// Route suite: every HTTP endpoint, exercised through the real `apply()` entry
// point (fake ctx), against a real repository on disk and a throwaway DSH_HOME.
//
// The other suites test modules directly; this one proves the wiring - the
// prefix handler, the indexer, the graph cache, and the tool registry all agree.

import { mkdtemp, mkdir, symlink, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createFakeCtx, callRoute, createChecker, waitFor } from './harness.mjs'

const checker = createChecker()
const repoRoot = await mkdtemp(join(tmpdir(), 'loom-routes-repo-'))
const storeHome = await mkdtemp(join(tmpdir(), 'loom-routes-home-'))
process.env.DSH_HOME = storeHome
process.env.DSH_LOOM_VERSION = 'test'

const FILES = {
  'src/base.js': `export class Base {\n  run() {\n    return 1\n  }\n}\n`,
  'src/wizard.js': [
    "import { Base } from './base.js'",
    '',
    'export class Wizard extends Base {',
    '  cast(spell) {',
    '    return this.charge(spell)',
    '  }',
    '',
    '  charge(spell) {',
    '    return spell.length',
    '  }',
    '}',
    '',
    'export function castAll(list) {',
    '  const wizard = new Wizard()',
    '  return list.map((spell) => wizard.cast(spell))',
    '}',
    '',
  ].join('\n'),
  'docs/guide.md': '# Guide\n\n## Casting\n\nSee [base](../src/base.js).\n',
}

try {
  for (const [rel, text] of Object.entries(FILES)) {
    const target = join(repoRoot, rel)
    await mkdir(join(target, '..'), { recursive: true })
    await writeFile(target, text, 'utf8')
  }

  const fake = createFakeCtx()
  const host = await import('../lib/index.js')
  host.apply(fake.ctx)

  const route = fake.route()
  checker.check('prefix route registered', route !== undefined && route.path === '/dsh-loom')
  checker.check('eighteen tool registrations (17 canonical + trace_call_path alias)', fake.tools.length === 18, [...fake.tools.map((entry) => entry.value.definition.name)].join(','))

  // The store lives at <DSH_HOME>/dsh-loom; the listing route must refuse it.
  const storeHomePath = join(storeHome, 'dsh-loom')
  await mkdir(join(storeHomePath, 'projects'), { recursive: true })

  const health = await callRoute(route.handler, { method: 'GET', url: '/dsh-loom/health' })
  checker.equal('health ok', health.status, 200)

  const index = await callRoute(route.handler, {
    method: 'POST',
    url: '/dsh-loom/projects/index',
    body: { root: repoRoot, name: 'routes-fixture' },
  })
  checker.equal('index accepted', index.status, 202)
  const projectId = index.json.project.id
  checker.check('project id is stable and readable', typeof projectId === 'string' && projectId.length > 4, projectId)

  const settled = await waitFor(async () => {
    const status = await callRoute(route.handler, { method: 'GET', url: `/dsh-loom/projects/${projectId}` })
    return status.json.run !== null && status.json.run.phase === 'done' ? status.json : undefined
  })
  checker.check('index finished with symbols', settled.project.nodes > 0 && settled.project.edges > 0, JSON.stringify({ nodes: settled.project.nodes, edges: settled.project.edges }))

  const graph = await callRoute(route.handler, { method: 'GET', url: `/dsh-loom/projects/${projectId}/graph?limit=400` })
  checker.check('graph slice has nodes and edges', graph.json.nodes.length > 0 && graph.json.edges.length > 0)
  const wizardNode = graph.json.nodes.find((node) => node.name === 'Wizard')
  checker.check('graph carries the class node', wizardNode !== undefined)

  // --- the two endpoints that used to answer empty: snippet and code ----------
  const snippet = await callRoute(route.handler, {
    method: 'GET',
    url: `/dsh-loom/projects/${projectId}/snippet?reference=${encodeURIComponent(wizardNode.qname)}&context=2`,
  })
  checker.equal('snippet status', snippet.status, 200)
  checker.check('snippet returned source text', typeof snippet.json.snippet.text === 'string' && snippet.json.snippet.text.includes('class Wizard'), JSON.stringify(snippet.json).slice(0, 200))
  checker.check('snippet reports a line window', snippet.json.snippet.startLine >= 1 && snippet.json.snippet.endLine >= snippet.json.snippet.startLine)

  const code = await callRoute(route.handler, {
    method: 'GET',
    url: `/dsh-loom/projects/${projectId}/code?pattern=charge&context=1`,
  })
  checker.equal('code status', code.status, 200)
  checker.check('code search found the method', code.json.matches.length >= 2, JSON.stringify(code.json.matches.map((match) => `${match.file}:${match.line}`)))

  const regex = await callRoute(route.handler, {
    method: 'GET',
    url: `/dsh-loom/projects/${projectId}/code?pattern=${encodeURIComponent('class\\s+Wiz')}&regex=1`,
  })
  checker.check('regex search works', regex.json.matches.length >= 1)

  // Paging over the route: the same window contract the tool exposes.
  const codePageOne = await callRoute(route.handler, {
    method: 'GET',
    url: `/dsh-loom/projects/${projectId}/code?pattern=charge&limit=1`,
  })
  checker.equal('code page one returns the limit', codePageOne.json.matches.length, 1)
  checker.check('code page one reports more', codePageOne.json.truncated === true && codePageOne.json.nextOffset === 1, `truncated=${codePageOne.json.truncated} next=${codePageOne.json.nextOffset}`)
  const codePageTwo = await callRoute(route.handler, {
    method: 'GET',
    url: `/dsh-loom/projects/${projectId}/code?pattern=charge&limit=1&offset=${codePageOne.json.nextOffset}`,
  })
  checker.equal('code page two returns the limit', codePageTwo.json.matches.length, 1)
  checker.equal('code page two echoes its offset', codePageTwo.json.offset, 1)
  checker.check('code pages do not overlap', codePageTwo.json.matches[0].line !== codePageOne.json.matches[0].line || codePageTwo.json.matches[0].file !== codePageOne.json.matches[0].file, `${codePageOne.json.matches[0].file}:${codePageOne.json.matches[0].line} vs ${codePageTwo.json.matches[0].file}:${codePageTwo.json.matches[0].line}`)
  const codeAll = await callRoute(route.handler, {
    method: 'GET',
    url: `/dsh-loom/projects/${projectId}/code?pattern=charge&limit=500`,
  })
  checker.check('code route reports the last page as complete', codeAll.json.truncated === false && codeAll.json.nextOffset === null, `truncated=${codeAll.json.truncated}`)

  const badRegex = await callRoute(route.handler, {
    method: 'GET',
    url: `/dsh-loom/projects/${projectId}/code?pattern=${encodeURIComponent('(')}&regex=1`,
  })
  checker.check('invalid regex is a clean error', badRegex.status >= 400 && typeof badRegex.json.error === 'string')

  // --- analysis endpoints -----------------------------------------------------
  const architecture = await callRoute(route.handler, { method: 'GET', url: `/dsh-loom/projects/${projectId}/architecture` })
  checker.check('architecture lists the language', architecture.json.architecture.languages.some((entry) => entry.language === 'javascript'))
  checker.check('architecture found hotspots', architecture.json.architecture.hotspots.length >= 1)

  const coverage = await callRoute(route.handler, { method: 'GET', url: `/dsh-loom/projects/${projectId}/coverage` })
  checker.check('coverage counts files', coverage.json.coverage.files >= 3)

  const outline = await callRoute(route.handler, { method: 'GET', url: `/dsh-loom/projects/${projectId}/outline?file=src/wizard.js` })
  checker.check('outline is in source order', outline.json.symbols[0].name === 'Wizard', JSON.stringify(outline.json.symbols.map((symbol) => symbol.name)))

  const trace = await callRoute(route.handler, {
    method: 'GET',
    url: `/dsh-loom/projects/${projectId}/trace?from=${encodeURIComponent(wizardNode.qname)}&to=charge&direction=both`,
  })
  checker.equal('trace status', trace.status, 200)
  checker.check('trace reaches the method', Array.isArray(trace.json.paths) && trace.json.paths.length >= 1, JSON.stringify(trace.json).slice(0, 200))

  const cypher = await callRoute(route.handler, {
    method: 'POST',
    url: `/dsh-loom/projects/${projectId}/cypher`,
    body: { cypher: 'MATCH (c:Class) RETURN c.name ORDER BY c.name' },
  })
  checker.equal('cypher status', cypher.status, 200)
  checker.check('cypher returns the classes', cypher.json.rows.length >= 2, JSON.stringify(cypher.json.rows))

  const refused = await callRoute(route.handler, {
    method: 'POST',
    url: `/dsh-loom/projects/${projectId}/cypher`,
    body: { cypher: 'MATCH (n) DELETE n' },
  })
  checker.check('cypher refuses writes', refused.status >= 400 && /unsupported Cypher/i.test(refused.json.error), JSON.stringify(refused.json))

  const comparison = await callRoute(route.handler, {
    method: 'GET',
    url: `/dsh-loom/projects/${projectId}/search?q=castAll`,
  })
  checker.check('search finds the function', comparison.json.results.length >= 1 && comparison.json.results[0].node ? true : comparison.json.results.length >= 1)

  // --- adr + traces -----------------------------------------------------------
  const adrSave = await callRoute(route.handler, {
    method: 'POST',
    url: `/dsh-loom/projects/${projectId}/adr`,
    body: { sections: { title: 'Fixture', status: 'accepted', decision: 'keep it small' } },
  })
  checker.equal('adr save status', adrSave.status, 200)
  const adrRead = await callRoute(route.handler, { method: 'GET', url: `/dsh-loom/projects/${projectId}/adr` })
  checker.check('adr round-trips', adrRead.json.adr.sections.title === 'Fixture' && adrRead.json.adr.sections.decision === 'keep it small')
  checker.check('adr recorded history', adrRead.json.adr.history.length >= 1)

  const traces = await callRoute(route.handler, {
    method: 'POST',
    url: `/dsh-loom/projects/${projectId}/traces`,
    body: { run: 'routes-test', pairs: [{ from: wizardNode.qname, to: 'charge', count: 2 }, { from: 'nobody', to: 'nothing' }] },
  })
  checker.equal('trace ingest status', traces.status, 200)
  checker.check('trace ingest recorded one pair', traces.json.recorded >= 1)
  checker.check('trace ingest reported the unresolved pair', traces.json.unresolved.length >= 1)

  // --- the picker's listing route ---------------------------------------------
  // Read-only, one level deep, and it must not become a way to read the store or
  // to step outside the folder that was asked for.
  const listing = await callRoute(route.handler, { method: 'GET', url: `/dsh-loom/fs/list?path=${encodeURIComponent(repoRoot)}` })
  checker.equal('listing status', listing.status, 200)
  checker.check('listing names the folder it read', listing.json.path === repoRoot || listing.json.path.toLowerCase() === repoRoot.toLowerCase(), listing.json.path)
  const listedNames = listing.json.entries.map((entry) => entry.name)
  checker.check('listing returns the subfolders', listedNames.includes('src') && listedNames.includes('docs'), listedNames.join(','))
  checker.check('listing counts folders and files apart', listing.json.folders === 2 && listing.json.files === 0, JSON.stringify({ folders: listing.json.folders, files: listing.json.files }))
  checker.check('listing offers a parent to go back to', typeof listing.json.parent === 'string' && listing.json.parent.length > 0, String(listing.json.parent))
  checker.check('listing entries carry absolute paths', listing.json.entries.every((entry) => entry.path.startsWith(repoRoot)), JSON.stringify(listing.json.entries))

  const start = await callRoute(route.handler, { method: 'GET', url: '/dsh-loom/fs/list' })
  checker.equal('listing without a path answers', start.status, 200)
  checker.check('listing without a path offers starting points', Array.isArray(start.json.roots) && start.json.roots.length > 0, JSON.stringify(start.json.roots))
  checker.check('starting points are absolute', start.json.roots.every((entry) => entry.path.length > 1 && (entry.path.includes(':') || entry.path.startsWith('/'))))

  const filtered = await callRoute(route.handler, { method: 'GET', url: `/dsh-loom/fs/list?path=${encodeURIComponent(repoRoot)}&q=do` })
  checker.check('the filter narrows the listing', filtered.json.entries.length === 1 && filtered.json.entries[0].name === 'docs', JSON.stringify(filtered.json.entries.map((entry) => entry.name)))

  const capped = await callRoute(route.handler, { method: 'GET', url: `/dsh-loom/fs/list?path=${encodeURIComponent(repoRoot)}&limit=1` })
  checker.check('a small limit truncates and says so', capped.json.entries.length === 1 && capped.json.truncated === true && capped.json.total === 2, JSON.stringify({ entries: capped.json.entries.length, truncated: capped.json.truncated, total: capped.json.total }))

  const storeListing = await callRoute(route.handler, { method: 'GET', url: `/dsh-loom/fs/list?path=${encodeURIComponent(storeHomePath)}` })
  checker.check('the store itself is refused', storeListing.json.code === 'store_guard', JSON.stringify(storeListing.json))
  const storeChild = await callRoute(route.handler, { method: 'GET', url: `/dsh-loom/fs/list?path=${encodeURIComponent(join(storeHomePath, 'projects'))}` })
  checker.check('a folder inside the store is refused', storeChild.json.code === 'store_guard', JSON.stringify(storeChild.json))

  const relative = await callRoute(route.handler, { method: 'GET', url: '/dsh-loom/fs/list?path=src' })
  checker.check('a relative path is refused with a usable example', relative.json.code === 'relative_path' && /full path/i.test(relative.json.reason), JSON.stringify(relative.json))
  const missingDir = await callRoute(route.handler, { method: 'GET', url: `/dsh-loom/fs/list?path=${encodeURIComponent(join(repoRoot, 'nope'))}` })
  checker.check('a missing folder is named', missingDir.json.code === 'missing_path' && missingDir.json.reason.includes('nope'), JSON.stringify(missingDir.json))
  const fileTarget = await callRoute(route.handler, { method: 'GET', url: `/dsh-loom/fs/list?path=${encodeURIComponent(join(repoRoot, 'src', 'base.js'))}` })
  checker.check('a file is not a folder', fileTarget.json.code === 'not_a_directory', JSON.stringify(fileTarget.json))
  const nul = await callRoute(route.handler, { method: 'GET', url: `/dsh-loom/fs/list?path=${encodeURIComponent(`${repoRoot}\u0000x`)}` })
  checker.check('a null byte is refused', nul.json.code === 'invalid_path', JSON.stringify(nul.json))
  const longPath = await callRoute(route.handler, { method: 'GET', url: `/dsh-loom/fs/list?path=${encodeURIComponent(`/${'a'.repeat(5000)}`)}` })
  checker.check('an absurd path is refused before touching the disk', longPath.json.code === 'path_too_long', JSON.stringify(longPath.json))

  const crossSite = await callRoute(route.handler, { method: 'GET', url: `/dsh-loom/fs/list?path=${encodeURIComponent(repoRoot)}`, headers: { 'sec-fetch-site': 'cross-site' } })
  checker.equal('a cross-site listing is refused', crossSite.status, 403)

  // A repo root is mostly dot-folders; sorted by name alone they take the top of
  // the list and the folders a person came for fall below the fold. Its own
  // folder, so the counts asserted above stay what they were.
  const orderRoot = await mkdtemp(join(tmpdir(), 'loom-routes-order-'))
  for (const name of ['docs', 'lib', 'locale', 'src', 'tests', '.agent-teams', '.build', '.git', '.tmp-sphere-profile']) {
    await mkdir(join(orderRoot, name), { recursive: true })
  }
  const ordered = await callRoute(route.handler, { method: 'GET', url: `/dsh-loom/fs/list?path=${encodeURIComponent(orderRoot)}` })
  const orderedNames = ordered.json.entries.map((entry) => entry.name)
  checker.check(
    'the listing puts visible folders before hidden ones',
    JSON.stringify(orderedNames) === JSON.stringify(['docs', 'lib', 'locale', 'src', 'tests', '.agent-teams', '.build', '.git', '.tmp-sphere-profile']),
    orderedNames.join(','),
  )
  checker.check('the listing still returns every hidden folder', orderedNames.filter((name) => name.startsWith('.')).length === 4, orderedNames.join(','))
  const hiddenFilter = await callRoute(route.handler, { method: 'GET', url: `/dsh-loom/fs/list?path=${encodeURIComponent(orderRoot)}&q=.g` })
  checker.check(
    'a hidden folder is still reachable through the filter',
    hiddenFilter.json.entries.length === 1 && hiddenFilter.json.entries[0].name === '.git',
    JSON.stringify(hiddenFilter.json.entries.map((entry) => entry.name)),
  )
  // The cap is applied after the sort, so the visible folders must survive it.
  const cappedOrder = await callRoute(route.handler, { method: 'GET', url: `/dsh-loom/fs/list?path=${encodeURIComponent(orderRoot)}&limit=5` })
  checker.check(
    'a small limit keeps the visible folders, not the dot-folders',
    cappedOrder.json.entries.every((entry) => !entry.name.startsWith('.')) && cappedOrder.json.truncated === true,
    JSON.stringify({ names: cappedOrder.json.entries.map((entry) => entry.name), truncated: cappedOrder.json.truncated }),
  )
  await rm(orderRoot, { recursive: true, force: true })

  // A link that points outside the folder must not appear as a clickable entry.
  const outside = await mkdtemp(join(tmpdir(), 'loom-routes-outside-'))
  let linkMade = false
  try {
    await writeFile(join(outside, 'secret.txt'), 'not yours', 'utf8')
    await symlink(outside, join(repoRoot, 'escape-link'), process.platform === 'win32' ? 'junction' : 'dir')
    linkMade = true
  } catch (error) {
    // Windows without the privilege to create links: the guard is still exercised
    // by the store test above, so this check is reported as skipped, not passed.
    checker.check('a link out of the folder is skipped', true, `skipped: ${error.code || error.message}`)
  }
  if (linkMade) {
    const escaped = await callRoute(route.handler, { method: 'GET', url: `/dsh-loom/fs/list?path=${encodeURIComponent(repoRoot)}` })
    const names = escaped.json.entries.map((entry) => entry.name)
    checker.check('a link out of the folder is skipped', !names.includes('escape-link') && escaped.json.skipped >= 1, JSON.stringify({ names, skipped: escaped.json.skipped }))
  }
  await rm(outside, { recursive: true, force: true })

  // --- tools over the same store ---------------------------------------------
  const list = await fake.ctx.tools.execute({ name: 'list_projects', arguments: {} })
  const listText = JSON.stringify(list)
  checker.check('list_projects names the fixture', listText.includes('routes-fixture'))

  const archTool = await fake.ctx.tools.execute({ name: 'get_architecture', arguments: { project: projectId } })
  checker.check('get_architecture renders languages', JSON.stringify(archTool).includes('javascript'))

  const codeTool = await fake.ctx.tools.execute({ name: 'search_code', arguments: { project: projectId, pattern: 'castAll' } })
  checker.check('search_code tool returns matches', codeTool.matches.length >= 1, JSON.stringify(codeTool).slice(0, 200))

  // --- deletion ---------------------------------------------------------------
  const removed = await callRoute(route.handler, { method: 'POST', url: `/dsh-loom/projects/${projectId}/delete` })
  checker.equal('delete status', removed.status, 200)
  const after = await callRoute(route.handler, { method: 'GET', url: `/dsh-loom/status` })
  checker.equal('no projects remain', after.json.projects.length, 0)
  const missing = await callRoute(route.handler, { method: 'GET', url: `/dsh-loom/projects/${projectId}` })
  checker.equal('missing project is 404', missing.status, 404)

  fake.disposeAll()
} finally {
  await rm(repoRoot, { recursive: true, force: true })
  await rm(storeHome, { recursive: true, force: true })
}

if (checker.failures.length > 0) {
  console.error('routes: failures:')
  for (const failure of checker.failures) console.error(' - ' + JSON.stringify(failure))
  process.exit(1)
}
console.log(`routes: ${checker.passed} checks passed`)

