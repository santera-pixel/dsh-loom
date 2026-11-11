// Index-flow suite: the paths a user actually walks when pointing Loom at a
// folder — including the ones that used to fail silently in the panel.
//
// Covers project-id derivation (dot folders, underscores, long and unicode
// names), the read-only root preview behind the form, every refusal message,
// and the rule that a rejected id can never create a directory.

import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createFakeCtx, callRoute, createChecker, waitFor } from './harness.mjs'

const checker = createChecker()
const base = await mkdtemp(join(tmpdir(), 'loom-flow-'))
const home = await mkdtemp(join(tmpdir(), 'loom-flow-home-'))
process.env.DSH_HOME = home
process.env.DSH_LOOM_VERSION = 'test'

const ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/

async function makeRepo(name, files = 1) {
  const root = join(base, name)
  await mkdir(root, { recursive: true })
  for (let index = 0; index < files; index += 1) {
    await writeFile(join(root, `mod${index}.js`), `export function fn${index}() {\n  return ${index}\n}\n`, 'utf8')
  }
  return root
}

const fake = createFakeCtx()
const host = await import('../lib/index.js')
host.apply(fake.ctx)
const route = fake.route()
const post = (url, body) => callRoute(route.handler, { method: 'POST', url, body })
const get = (url) => callRoute(route.handler, { method: 'GET', url })
// The preview is read-only, so the suite exercises the GET surface.
const inspectRoot = (root) => get(`/dsh-loom/projects/inspect?root=${encodeURIComponent(root)}`)

try {
  await get('/dsh-loom/health')

  // ---------------------------------------------------------------- ids ---
  const NAMES = [
    { name: '.dotrepo', why: 'a folder whose name starts with a dot' },
    { name: '_team', why: 'a folder whose name starts with an underscore' },
    { name: 'a'.repeat(70), why: 'a folder name longer than the id limit' },
    { name: '项目repo', why: 'a name with no ASCII letters at all' },
    { name: 'My Repo', why: 'a name with a space' },
  ]
  for (const entry of NAMES) {
    const root = await makeRepo(entry.name)
    const inspect = await inspectRoot(root)
    checker.check(`${entry.why}: the preview finds files`, inspect.json.indexable === true && inspect.json.fileCount >= 1, JSON.stringify(inspect.json.code))
    const accepted = await post('/dsh-loom/projects/index', { root })
    checker.equal(`${entry.why}: indexing is accepted`, accepted.status, 202)
    const id = accepted.json.project?.id ?? ''
    checker.check(`${entry.why}: the id is usable as a folder name`, ID_PATTERN.test(id), id)
    checker.check(`${entry.why}: the id fits the 64-character cap`, id.length <= 64, `${id.length} chars: ${id}`)
    const done = await waitFor(async () => {
      const status = await get(`/dsh-loom/projects/${encodeURIComponent(id)}`)
      return status.json.run !== null && ['done', 'failed', 'cancelled'].includes(status.json.run.phase) ? status.json : undefined
    })
    checker.check(`${entry.why}: the run finishes and stores a graph`, done.run.phase === 'done' && done.project.nodes > 0, `${done.run.phase} nodes=${done.project.nodes}`)
  }

  // The same folder twice must produce the same id.
  const stableRoot = await makeRepo('stable')
  const first = await post('/dsh-loom/projects/index', { root: stableRoot })
  const second = await post('/dsh-loom/projects/index', { root: stableRoot })
  checker.equal('the same root derives the same project id', first.json.project.id, second.json.project.id)

  // ---------------------------------------------------------- previews ---
  const cases = [
    { label: 'a relative path', root: 'src', code: 'relative_root' },
    { label: 'a missing folder', root: join(base, 'nope'), code: 'missing_root' },
    { label: 'a file instead of a folder', root: join(base, '.dotrepo', 'mod0.js'), code: 'not_a_directory' },
    { label: 'Loom’s own store parent', root: join(home, 'dsh-loom'), code: 'store_guard' },
  ]
  for (const entry of cases) {
    const inspect = await inspectRoot(entry.root)
    checker.equal(`${entry.label}: the preview explains the refusal`, inspect.json.code, entry.code)
    if (entry.code === 'store_guard') checker.equal(`${entry.label}: storeGuard is explicit`, inspect.json.storeGuard, true)
    checker.check(`${entry.label}: the refusal is not indexable`, inspect.json.indexable === false)
    checker.check(`${entry.label}: the refusal carries a readable reason`, typeof inspect.json.reason === 'string' && inspect.json.reason.length > 8)
    const rejected = await post('/dsh-loom/projects/index', { root: entry.root })
    checker.equal(`${entry.label}: indexing is refused with the same code`, rejected.json.code, entry.code)
    checker.equal(`${entry.label}: refusal is a 400`, rejected.status, 400)
    checker.check(
      `${entry.label}: the refusal names the path, the reason and the fix`,
      rejected.json.error.includes(entry.root) && /use the full path|check the folder name|index a project folder|index the project folder|pick the project folder/i.test(rejected.json.error),
      String(rejected.json.error),
    )
  }

  const emptyRoot = await mkdtemp(join(base, 'empty-'))
  const empty = await inspectRoot(emptyRoot)
  checker.equal('an empty folder reports no_files', empty.json.code, 'no_files')
  checker.check('an empty folder explains what it probably is', empty.json.warnings.join(' ').includes('build output'))
  checker.equal('an empty folder cannot be submitted', empty.json.indexable, false)

  const languages = empty.json.languages
  checker.check('the preview always returns a language list', Array.isArray(languages))

  const projectsBeforeInspect = (await get('/dsh-loom/status')).json.projects.length
  const rich = await inspectRoot(stableRoot)
  checker.equal('the inspect endpoint creates and changes nothing', (await get('/dsh-loom/status')).json.projects.length, projectsBeforeInspect)
  checker.check('the preview names the language it found', rich.json.languages.some((entry) => entry.language === 'javascript'))
  checker.check('the preview samples the files it would index', Array.isArray(rich.json.sample) && rich.json.sample.length > 0, JSON.stringify(rich.json.sample))
  checker.check('the preview reports bytes and folders', rich.json.totalBytes > 0 && rich.json.directories >= 0)

  // ------------------------------------------------------- id refusals ---
  const before = (await get('/dsh-loom/status')).json.projects.length
  const traversal = await post('/dsh-loom/projects/index', { root: stableRoot, projectId: '../escape' })
  checker.equal('a traversal id is refused', traversal.status, 400)
  checker.equal('a traversal id gets its own code', traversal.json.code, 'invalid_project_id')
  const after = (await get('/dsh-loom/status')).json.projects.length
  checker.equal('a refused id creates no project', after, before)

  // The store rejects a bad id directly instead of with a null dereference.
  const store = new host.internals.LoomStore(home)
  await store.load()
  let message = ''
  try {
    await store.upsertProject({ id: '.bad', name: 'bad', root: join(base, '.bad') })
  } catch (error) {
    message = String(error && error.message)
  }
  checker.check('the store names the bad id and the rule', message.includes('not usable as a folder name') && message.includes('.bad'), message)
  let patchMessage = ''
  try {
    await store.patchProject('missing-project', { status: 'indexing' })
  } catch (error) {
    patchMessage = String(error && error.message)
  }
  checker.check('patching an unknown project fails cleanly', patchMessage.includes('unknown project'), patchMessage)
} finally {
  await new Promise((resolve) => setTimeout(resolve, 50))
}

console.log(`index-flow: ${checker.passed} checks passed`)
if (checker.failures.length > 0) {
  for (const failure of checker.failures) console.error(`  FAIL ${failure.label}${failure.detail ? ` — ${failure.detail}` : ''}`)
  process.exit(1)
}
