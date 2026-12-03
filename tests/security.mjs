// Security suite: regression coverage for every finding of the adversarial audit.
//
// Each block names the hole it pins shut: a project id that walks out of the
// store directory, a cross-site write, a git argument that becomes an option, a
// Cypher cross product that eats the heap, and the three tool contracts whose
// renderers disagreed with their executors.

import { execFile } from 'node:child_process'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, sep } from 'node:path'
import { createChecker, createFakeCtx, callRoute, waitFor } from './harness.mjs'

const checker = createChecker()
const temp = []

async function tempDir(prefix) {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  temp.push(dir)
  return dir
}

function git(args, cwd) {
  return new Promise((resolvePromise, rejectPromise) => {
    execFile('git', args, { cwd, windowsHide: true }, (error, stdout) => {
      if (error) rejectPromise(error)
      else resolvePromise(stdout)
    })
  })
}

const storeHome = await tempDir('loom-sec-home-')
const repoRoot = await tempDir('loom-sec-repo-')

process.env.DSH_HOME = storeHome
process.env.DSH_LOOM_VERSION = 'test'

const { internals } = await import('../lib/index.js')
const { LoomStore, LoomGraph, makeNode, runCypher, detectChanges } = internals

try {
  // --- 1. a project id is a directory name, never a path -------------------
  {
    const store = new LoomStore(storeHome)
    await store.load()
    checker.check('the registry has no prototype', Object.getPrototypeOf(store.registry.projects) === null)

    const hostile = ['../victim', 'a/b', 'a\\b', '__proto__', 'constructor', 'prototype', '', '.', '..']
    for (const id of hostile) {
      let refused = false
      try {
        store.projectDir(id)
      } catch {
        refused = true
      }
      checker.check(`projectDir refuses ${JSON.stringify(id)}`, refused)
    }
    checker.check('projectDir accepts a normal id', store.projectDir('repo-1a2b3c4d').endsWith('repo-1a2b3c4d'))
    checker.check('getProject does not resolve Object keys', store.getProject('constructor') === undefined)
    checker.check('getProject does not resolve a missing id', store.getProject('nope') === undefined)
  }

  // --- 2. delete cannot be pointed outside the store ----------------------
  {
    const home = await tempDir('loom-sec-del-')
    const victim = join(home, 'victim')
    await mkdir(victim, { recursive: true })
    await writeFile(join(victim, 'keep.txt'), 'precious', 'utf8')
    const store = new LoomStore(home)
    await store.load()
    let refused = false
    try {
      await store.removeProject('../victim')
    } catch {
      refused = true
    }
    checker.check('removeProject refuses a traversal id', refused)
    checker.check('the victim directory survived', existsSync(join(victim, 'keep.txt')))
  }

  // --- 3. routes refuse hostile ids and cross-site writes ------------------
  const FILES = {
    'src/base.js': 'export class Base {\n  run() {\n    return 1\n  }\n}\n',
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

  for (const [rel, text] of Object.entries(FILES)) {
    const target = join(repoRoot, rel)
    await mkdir(join(repoRoot, rel, '..'), { recursive: true })
    await writeFile(target, text, 'utf8')
  }

  const victimDir = join(storeHome, 'victim')
  await mkdir(victimDir, { recursive: true })
  await writeFile(join(victimDir, 'keep.txt'), 'precious', 'utf8')

  const fake = createFakeCtx()
  const host = await import('../lib/index.js')
  host.apply(fake.ctx)
  const route = fake.route()
  await callRoute(route.handler, { method: 'GET', url: '/dsh-loom/health' })

  const traversal = await callRoute(route.handler, {
    method: 'POST',
    url: '/dsh-loom/projects/index',
    body: { root: repoRoot, projectId: '../../victim' },
  })
  checker.equal('index rejects a traversal project id', traversal.status, 400)

  const prototypeId = await callRoute(route.handler, {
    method: 'POST',
    url: '/dsh-loom/projects/index',
    body: { root: repoRoot, projectId: '__proto__' },
  })
  checker.equal('index rejects a prototype project id', prototypeId.status, 400)

  const deleteAttempt = await callRoute(route.handler, {
    method: 'POST',
    url: '/dsh-loom/projects/%2E%2E%2F%2E%2E%2Fvictim/delete',
  })
  checker.check(
    'delete of an encoded traversal id is refused',
    deleteAttempt.status === 404 || deleteAttempt.status === 400,
    String(deleteAttempt.status),
  )
  checker.check('the route victim survived', existsSync(join(victimDir, 'keep.txt')))

  const crossSite = await callRoute(route.handler, {
    method: 'POST',
    url: '/dsh-loom/settings',
    body: { maxFiles: 7 },
    headers: { 'content-type': 'text/plain;charset=UTF-8', 'sec-fetch-site': 'cross-site' },
  })
  checker.equal('a cross-site settings write is refused', crossSite.status, 403)
  checker.equal('the refusal names its reason', crossSite.json === null ? '' : crossSite.json.code, 'cross_site_refused')
  const afterSettings = await callRoute(route.handler, { method: 'GET', url: '/dsh-loom/settings' })
  checker.check('the cross-site write did not persist', !afterSettings.text.includes('"maxFiles":7'), afterSettings.text.slice(0, 160))

  const evilOrigin = await callRoute(route.handler, {
    method: 'POST',
    url: '/dsh-loom/settings',
    body: { maxFiles: 7 },
    headers: { origin: 'https://evil.example' },
  })
  checker.equal('a foreign Origin is refused', evilOrigin.status, 403)

  const crossSiteRead = await callRoute(route.handler, {
    method: 'GET',
    url: '/dsh-loom/health',
    headers: { 'sec-fetch-site': 'cross-site' },
  })
  checker.equal('cross-site reads stay open', crossSiteRead.status, 200)

  const sameOrigin = await callRoute(route.handler, {
    method: 'POST',
    url: '/dsh-loom/settings',
    body: { maxFiles: 321 },
    headers: { 'sec-fetch-site': 'same-origin', origin: 'http://127.0.0.1:52851', host: '127.0.0.1:52851' },
  })
  checker.equal('a same-origin write is allowed', sameOrigin.status, 200)

  const index = await callRoute(route.handler, {
    method: 'POST',
    url: '/dsh-loom/projects/index',
    body: { root: repoRoot, name: 'security-fixture' },
  })
  checker.equal('a normal index is accepted', index.status, 202)
  const projectId = index.json.project.id
  await waitFor(async () => {
    const status = await callRoute(route.handler, { method: 'GET', url: `/dsh-loom/projects/${projectId}` })
    return status.json.run !== null && status.json.run.phase === 'done' ? status.json : undefined
  })

  // --- 3b. the store guard survives every spelling of the same folder ------
  //
  // `listDirectory` and `describeRoot` compare `realpath()` output with a
  // case-sensitive string prefix (src/host/10-util.js:256). A UNC alias of the
  // same folder resolves to a different string, so the guard has to normalise
  // before it compares. These cases pin that shut.
  {
    // The host builds its store from DSH_HOME, so the guarded folder is
    // `<DSH_HOME>/dsh-loom`, not the DSH home itself.
    const storePath = join(storeHome, 'dsh-loom')
    const unc = `\\\\localhost\\${storePath.replace(/^([A-Za-z]):/, '$1$')}`

    const spellings = [
      storePath,
      storePath.toUpperCase(),
      storePath.toLowerCase(),
      `${storePath}${sep}`,
      `${storePath}${sep}projects`,
      `${storePath}${sep}projects${sep}..`,
      `${storePath}${sep}.`,
      storePath.replace(/\\/g, '/'),
      `\\\\?\\${storePath}`,
      `\\\\.\\${storePath}`,
    ]
    for (const spelling of spellings) {
      const answer = await callRoute(route.handler, { method: 'GET', url: `/dsh-loom/fs/list?path=${encodeURIComponent(spelling)}` })
      checker.equal(`fs/list refuses the store as ${spelling.slice(0, 48)}`, answer.json === null ? '' : answer.json.code, 'store_guard')
    }

    // A UNC alias of the store used to slip past the guard: `isInside` was a
    // case-sensitive prefix test and `realpath()` hands a UNC path back
    // unchanged, so `\\localhost\C$\...` never matched `C:\...`. The guard now
    // folds the Windows spellings onto one form (see `canonicalPath` in
    // src/host/10-util.js) and compares real folders, so these are strict.
    const uncListing = await callRoute(route.handler, { method: 'GET', url: `/dsh-loom/fs/list?path=${encodeURIComponent(unc)}` })
    checker.check(
      'fs/list refuses the store through a UNC alias',
      uncListing.status === 200 && uncListing.json !== null && uncListing.json.code === 'store_guard',
      `${uncListing.status} ${uncListing.json === null ? '' : uncListing.json.code}`,
    )

    const uncInspect = await callRoute(route.handler, {
      method: 'POST',
      url: '/dsh-loom/projects/inspect',
      body: { root: unc },
    })
    checker.check(
      'inspect refuses the store through a UNC alias',
      uncInspect.json !== null && uncInspect.json.storeGuard === true && uncInspect.json.indexable === false,
      JSON.stringify(uncInspect.json).slice(0, 160),
    )

    const uncIndex = await callRoute(route.handler, {
      method: 'POST',
      url: '/dsh-loom/projects/index',
      body: { root: unc },
    })
    checker.check('index refuses the store through a UNC alias', uncIndex.status !== 202, `${uncIndex.status} ${uncIndex.text.slice(0, 120)}`)

    const parent = await callRoute(route.handler, { method: 'POST', url: '/dsh-loom/projects/inspect', body: { root: dirname(storePath) } })
    checker.check('inspect refuses a folder that contains the store', parent.json === null || parent.json.indexable !== true, JSON.stringify(parent.json))
  }

  // --- 3c. the listing route refuses what it cannot answer -----------------
  {
    const oversized = await callRoute(route.handler, {
      method: 'POST',
      url: '/dsh-loom/projects/inspect',
      body: 'x'.repeat(300 * 1024),
      headers: { 'content-type': 'application/json' },
    })
    checker.equal('an oversized body is refused', oversized.status, 400)
    checker.check('the refusal names the limit', /exceeds/i.test(oversized.text), oversized.text.slice(0, 120))

    const malformed = await callRoute(route.handler, {
      method: 'POST',
      url: '/dsh-loom/projects/inspect',
      body: '{"root":',
      headers: { 'content-type': 'application/json' },
    })
    checker.equal('a malformed JSON body is refused', malformed.status, 400)

    for (const body of [{ root: 123 }, { root: [] }, { root: null }, {}]) {
      const answer = await callRoute(route.handler, { method: 'POST', url: '/dsh-loom/projects/inspect', body })
      checker.equal(`inspect answers ${JSON.stringify(body)} with a reason`, answer.status, 200)
      checker.check(`inspect explains ${JSON.stringify(body)}`, typeof answer.json.reason === 'string' && answer.json.reason !== '', JSON.stringify(answer.json).slice(0, 160))
      checker.check(`inspect does not index ${JSON.stringify(body)}`, answer.json.indexable !== true, JSON.stringify(answer.json).slice(0, 160))
    }

    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']) {
      const answer = await callRoute(route.handler, { method, url: '/dsh-loom/fs/list' })
      checker.equal(`fs/list does not answer ${method}`, answer.status, 404)
    }

    const crossSiteList = await callRoute(route.handler, {
      method: 'GET',
      url: `/dsh-loom/fs/list?path=${encodeURIComponent(repoRoot)}`,
      headers: { 'sec-fetch-site': 'cross-site' },
    })
    checker.equal('a cross-site listing is refused', crossSiteList.status, 403)
    checker.equal('the listing refusal names its reason', crossSiteList.json === null ? '' : crossSiteList.json.code, 'cross_site_refused')

    const concurrent = await Promise.all(
      Array.from({ length: 24 }, () => callRoute(route.handler, { method: 'GET', url: `/dsh-loom/fs/list?path=${encodeURIComponent(repoRoot)}` })),
    )
    checker.check('concurrent listings all answer', concurrent.every((answer) => answer.status === 200))
    checker.check('concurrent listings agree', new Set(concurrent.map((answer) => answer.text)).size === 1)
  }

  // --- 4. a tool argument cannot become a git option ----------------------
  {
    const repo = await tempDir('loom-sec-git-')
    await writeFile(join(repo, 'a.js'), 'export const a = 1\n', 'utf8')
    await git(['init', '-q'], repo)
    await git(['add', 'a.js'], repo)
    await git(['-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit', '-q', '-m', 'init'], repo)

    const graph = new LoomGraph('git-fixture')
    const pwned = join(repo, 'pwned.txt')
    let refused = false
    try {
      await detectChanges(graph, { root: repo, base: `--output=${pwned}` })
    } catch {
      refused = true
    }
    checker.check('detect_changes refuses an option-shaped base', refused)
    checker.check('no file was written by git', !existsSync(pwned))

    let control
    try {
      control = await detectChanges(graph, { root: repo, base: 'HEAD' })
    } catch {
      control = undefined
    }
    checker.check('detect_changes still accepts HEAD', typeof control === 'object' && control !== null)
  }

  // --- 5. Cypher cannot materialise an unbounded cross product ------------
  {
    const graph = new LoomGraph('budget-fixture')
    for (let index = 0; index < 60; index += 1) {
      graph.addNode(
        makeNode({ label: 'Function', name: `f${index}`, qname: `budget.f${index}`, file: 'src/a.js', line: index + 1 }),
      )
    }
    let message = ''
    try {
      runCypher(graph, 'MATCH (a),(b),(c) RETURN count(*)')
    } catch (error) {
      message = String(error.message)
    }
    checker.check('a cartesian query hits the row budget', message.includes('before LIMIT'), message.slice(0, 160))
    const small = JSON.stringify(runCypher(graph, 'MATCH (n) RETURN count(*)'))
    checker.check('a bounded query still answers', small.includes('60'), small.slice(0, 160))
  }

  // --- 6. tool contracts: renderers agree with executors ------------------
  {
    const wait = fake.tool('index_repository')
    const value = await wait.execute({ root: repoRoot, wait: true }, {})
    checker.check(
      'index_repository wait:true returns the run',
      value.status === 'done' && value.run !== undefined,
      JSON.stringify({ status: value.status, hasRun: value.run !== undefined }),
    )
    let thrown = ''
    let rendered = ''
    try {
      rendered = wait.output.render({}, value)[0].text
    } catch (error) {
      thrown = String(error.message)
    }
    checker.check('index_repository render does not throw', thrown === '', thrown)
    checker.check('index_repository render has no undefined fields', !rendered.includes('undefined'), rendered.slice(0, 200))

    const search = fake.tool('search_code')
    const found = await search.execute({ pattern: 'Wizard', project: projectId }, {})
    const searchText = search.output.render({}, found)[0].text
    checker.check('search_code render has no undefined fields', !searchText.includes('undefined'), searchText.slice(0, 200))
    checker.check('search_code render states a match count', /\d+ match\(es\) in \d+ file/.test(searchText), searchText.slice(0, 140))

    const outline = fake.tool('get_file_outline')
    const limited = await outline.execute({ file: 'src/wizard.js', project: projectId, label: 'Class', limit: 1 }, {})
    checker.check('get_file_outline honours limit', limited.count === 1, String(limited.count))
    checker.check(
      'get_file_outline honours label',
      Array.isArray(limited.symbols) && limited.symbols.every((symbol) => symbol.label === 'Class'),
      JSON.stringify((limited.symbols ?? []).map((symbol) => symbol.label)),
    )
    const capped = await outline.execute({ file: 'src/wizard.js', project: projectId, limit: 2 }, {})
    checker.check('get_file_outline honours a bare limit', capped.count === 2, String(capped.count))
    checker.check('get_file_outline reports what it truncated', capped.total > capped.count, `${capped.count}/${capped.total}`)
    const all = await outline.execute({ file: 'src/wizard.js', project: projectId }, {})
    checker.check('get_file_outline returns everything under the cap', all.count === all.total, `${all.count}/${all.total}`)
  }
} finally {
  for (const dir of temp) await rm(dir, { recursive: true, force: true })
}

const failures = checker.failures
if (failures.length > 0) {
  console.error(`security: ${failures.length} check(s) failed`)
  for (const failure of failures) console.error(`  - ${failure.label}${failure.detail ? ` (${failure.detail})` : ''}`)
  process.exit(1)
}
console.log(`security: ${checker.passed} checks passed`)