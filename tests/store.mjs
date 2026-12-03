// Store: crash-safe persistence, quarantine, settings clamps, graph cache.
import { chmod, mkdtemp, readFile, readdir, rm, writeFile, mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createChecker } from './harness.mjs'

const { internals } = await import('../lib/index.js')
const { LoomStore, LoomGraph, nodeIdOf } = internals
const checker = createChecker()

const roots = []

/** A throwaway store home, removed at the end of the suite. */
async function freshHome() {
  const home = await mkdtemp(join(tmpdir(), 'loom-store-'))
  roots.push(home)
  return home
}

function sampleGraph(project, name) {
  const graph = new LoomGraph(project)
  graph.addNode({
    id: nodeIdOf(project, 'Function', `${project}.src.a.${name}`),
    label: 'Function',
    name,
    qname: `${project}.src.a.${name}`,
    file: 'src/a.js',
    line: 1,
    endLine: 3,
  })
  return graph
}

// --- registry lifecycle ---------------------------------------------------
{
  const home = await freshHome()
  const store = new LoomStore(home)
  await store.load()
  checker.check('load creates the home directory', existsSync(home))
  checker.equal('fresh store has no projects', store.listProjects().length, 0)
  checker.equal('status reports its home', store.status().home, home)
  checker.check('default settings are present', store.settings.maxFiles > 0 && Array.isArray(store.settings.excludes))

  const created = await store.upsertProject({
    id: 'demo-1',
    name: 'Demo',
    root: join(home, 'repo'),
    languages: { javascript: 3 },
  })
  checker.equal('upsert returns the entry', created.id, 'demo-1')
  checker.check('upsert stamps updatedAt', created.updatedAt > 0)
  checker.equal('upsert requires an id', await store.upsertProject({ name: 'x' }).then(() => 'no throw', () => 'throws'), 'throws')

  const reloaded = new LoomStore(home)
  await reloaded.load()
  checker.equal('a new instance sees the persisted project', reloaded.listProjects().length, 1)
  checker.equal('persisted fields survive', reloaded.getProject('demo-1').languages.javascript, 3)
  checker.equal('normalised status is idle', reloaded.getProject('demo-1').status, 'idle')
}
{
  const home = await freshHome()
  const store = new LoomStore(home)
  await store.load()
  await store.upsertProject({ id: 'a-1', name: 'Alpha', root: join(home, 'alpha') })
  await store.upsertProject({ id: 'b-2', name: 'Beta', root: join(home, 'beta') })

  checker.equal('findProject by id', store.findProject('a-1')?.name, 'Alpha')
  checker.equal('findProject by absolute root', store.findProject(join(home, 'beta'))?.id, 'b-2')
  checker.equal('findProject by name, case-insensitive', store.findProject('alpha')?.id, 'a-1')
  checker.equal('findProject of unknown reference', store.findProject('gamma'), undefined)
  checker.equal('findProject of empty reference', store.findProject(''), undefined)

  const patched = await store.patchProject('a-1', { nodes: 12, status: 'indexing' })
  checker.equal('patch applies a field', patched.nodes, 12)
  checker.equal('patch keeps the id', patched.id, 'a-1')
  const reloaded = new LoomStore(home)
  await reloaded.load()
  checker.equal('patch is persisted', reloaded.getProject('a-1').nodes, 12)
  checker.equal(
    'patch of an unknown project throws',
    await store.patchProject('nope', { nodes: 1 }).then(() => 'no throw', () => 'throws'),
    'throws',
  )

  await store.removeProject('b-2')
  checker.equal('removeProject drops the entry', store.getProject('b-2'), undefined)
  checker.check('removeProject is persisted', !existsSync(join(home, 'projects', 'b-2')))
}

// --- corrupt-file quarantine ---------------------------------------------
{
  const home = await freshHome()
  await mkdir(home, { recursive: true })
  await writeFile(join(home, 'registry.json'), '{ this is not json', 'utf8')
  const store = new LoomStore(home)
  await store.load()
  const files = await readdir(home)
  checker.equal('corrupt registry leaves no projects', store.listProjects().length, 0)
  checker.check('corrupt registry is quarantined, not deleted', files.some((name) => name.startsWith('registry.json.corrupt-')))
  checker.check('recovery explains what happened', store.status().recovery.includes('registry'))
  checker.check('recovery names the quarantined file', store.status().recovery.includes('registry.json.corrupt-'))
}
{
  const home = await freshHome()
  const store = new LoomStore(home)
  await store.load()
  await store.upsertProject({ id: 'demo-2', name: 'Demo', root: join(home, 'repo') })
  await mkdir(store.projectDir('demo-2'), { recursive: true })
  await writeFile(store.graphPath('demo-2'), '{"nodes": [', 'utf8')

  const graph = await store.readGraph('demo-2')
  checker.equal('corrupt graph reads as undefined', graph, undefined)
  const files = await readdir(store.projectDir('demo-2'))
  checker.check('corrupt graph is quarantined', files.some((name) => name.startsWith('graph.json.corrupt-')))
  const entry = store.getProject('demo-2')
  checker.equal('corrupt graph marks the project errored', entry.status, 'error')
  checker.check('corrupt graph records a message', entry.error.includes('graph payload'))
  checker.equal('missing graph reads as undefined', await store.readGraph('demo-3'), undefined)
}
{
  // A run that died mid-index leaves `status:indexing` on disk. No run can
  // survive a restart, so load() has to reconcile it — otherwise the card claims
  // to be indexing forever over an empty graph, which is what shipped in 1.5.
  const home = await freshHome()
  await mkdir(home, { recursive: true })
  await writeFile(
    join(home, 'registry.json'),
    JSON.stringify({
      projects: {
        'stuck-1': {
          id: 'stuck-1',
          name: 'Stuck',
          root: join(home, 'stuck'),
          status: 'indexing',
          nodes: 0,
          edges: 0,
          files: 0,
        },
        'fine-1': { id: 'fine-1', name: 'Fine', root: join(home, 'fine'), status: 'idle', nodes: 3 },
      },
    }),
    'utf8',
  )
  const store = new LoomStore(home)
  await store.load()
  const stuck = store.getProject('stuck-1')
  checker.equal('an interrupted run loads as errored, not indexing', stuck.status, 'error')
  checker.check('the interrupted run says it was interrupted', stuck.error.includes('interrupted before it finished'))
  checker.check('recovery counts the reconciled run', store.status().recovery.includes('1 interrupted index run(s)'))
  checker.equal('a healthy project is left alone', store.getProject('fine-1').status, 'idle')
  const onDisk = JSON.parse(await readFile(join(home, 'registry.json'), 'utf8'))
  checker.equal('the reconciled status is persisted', onDisk.projects['stuck-1'].status, 'error')
}
{
  // The write-back must never be able to fail the load. A store that cannot be
  // written — read-only, or held open by another process — is exactly the state
  // a crash leaves behind, so failing here would make the repair break the
  // plugin: `loaded` stays false and every route re-runs the failing load.
  const home = await freshHome()
  await mkdir(home, { recursive: true })
  const registryFile = join(home, 'registry.json')
  await writeFile(
    registryFile,
    JSON.stringify({ projects: { 'stuck-2': { id: 'stuck-2', name: 'Stuck', root: join(home, 'stuck'), status: 'indexing' } } }),
    'utf8',
  )
  await chmod(registryFile, 0o444)
  const store = new LoomStore(home)
  let loadError
  try {
    await store.load()
  } catch (error) {
    loadError = error
  }
  checker.equal('a read-only registry still loads', loadError, undefined)
  checker.equal('the read-only store is marked loaded', store.loaded, true)
  checker.equal('the correction still applies in memory', store.getProject('stuck-2').status, 'error')
  checker.check('recovery says the correction could not be written back', store.status().recovery.includes('could not be written back'))
  await chmod(registryFile, 0o666)
  const stillIndexing = JSON.parse(await readFile(registryFile, 'utf8')).projects['stuck-2'].status
  checker.equal('the read-only file keeps its old status on disk', stillIndexing, 'indexing')
  // Once the file is writable again, the next write persists the correction.
  await store.persist()
  const healed = JSON.parse(await readFile(registryFile, 'utf8')).projects['stuck-2'].status
  checker.equal('the next successful write persists the correction', healed, 'error')
}

// --- settings -------------------------------------------------------------
{
  const home = await freshHome()
  const store = new LoomStore(home)
  await store.load()
  const saved = await store.saveSettings({ maxFiles: 0, maxFileSizeKb: 1, maxNodes: 10, indexTests: false })
  checker.equal('maxFiles is clamped to the floor', saved.maxFiles, 1)
  checker.equal('maxFileSizeKb is clamped to the floor', saved.maxFileSizeKb, 8)
  checker.equal('maxNodes is clamped to the floor', saved.maxNodes, 100)
  checker.equal('indexTests can be turned off', saved.indexTests, false)
  const reloaded = new LoomStore(home)
  await reloaded.load()
  checker.equal('settings persist', reloaded.settings.maxFiles, 1)
  const odd = await store.saveSettings({ excludes: ['', '  ', '**/vendor/**', 42] })
  checker.equal('excludes keep only non-empty strings', odd.excludes.join('|'), '**/vendor/**')
}

// --- graph files + cache --------------------------------------------------
{
  const home = await freshHome()
  const store = new LoomStore(home)
  await store.load()
  await store.upsertProject({ id: 'demo-4', name: 'Demo', root: join(home, 'repo') })

  const graph = sampleGraph('demo-4', 'alpha')
  await store.writeGraph('demo-4', graph)
  checker.check('writeGraph creates the payload', existsSync(store.graphPath('demo-4')))
  const leftOver = (await readdir(store.projectDir('demo-4'))).filter((name) => name.includes('.tmp-'))
  checker.equal('writeGraph leaves no temp files', leftOver.length, 0)

  const first = await store.openGraph('demo-4')
  const second = await store.openGraph('demo-4')
  checker.equal('openGraph restores the node count', first.nodes.size, 1)
  checker.check('openGraph serves the cached instance', first === second)
  checker.equal('cached graph resolves its symbol', second.resolveNode('alpha')?.name, 'alpha')

  await store.writeGraph('demo-4', sampleGraph('demo-4', 'beta'))
  const third = await store.openGraph('demo-4')
  checker.check('a rewrite invalidates the cache', third !== first)
  checker.equal('the rewrite is visible', third.resolveNode('beta')?.name, 'beta')

  store.forgetGraph('demo-4')
  const fourth = await store.openGraph('demo-4')
  checker.check('forgetGraph forces a re-read', fourth !== third)

  await store.removeProject('demo-4')
  checker.check('removeProject drops the graph file', !existsSync(store.graphPath('demo-4')))
}
{
  const home = await freshHome()
  const store = new LoomStore(home)
  await store.load()
  for (let index = 0; index < 6; index += 1) {
    const id = `cache-${index}`
    await store.upsertProject({ id, name: id, root: join(home, id) })
    await store.writeGraph(id, sampleGraph(id, `fn${index}`))
    await store.openGraph(id)
  }
  checker.equal('graph cache is bounded', store.graphCache.size, store.graphCacheLimit)
  checker.check('the newest entry survives eviction', store.graphCache.has('cache-5'))
  checker.check('the oldest entry was evicted', !store.graphCache.has('cache-0'))
}

// --- a home that cannot be created ----------------------------------------
{
  // Same class of failure as a registry that cannot be written: a read-only
  // profile, or a DSH_HOME whose parent is a file. Left unguarded, the mkdir
  // rejected the load and every route answered 400 with a raw errno string.
  const outer = await freshHome()
  const blocked = join(outer, 'not-a-dir')
  await writeFile(blocked, 'a file where the home should be\n', 'utf8')
  const store = new LoomStore(join(blocked, 'dsh-loom'))
  let loadError
  try {
    await store.load()
  } catch (error) {
    loadError = error
  }
  checker.equal('a home that cannot be created still loads', loadError, undefined)
  checker.equal('the broken-home store is marked loaded', store.loaded, true)
  checker.check('recovery says the store folder could not be created', store.status().recovery.includes('the store folder could not be created'))
  checker.check('status carries the underlying error', store.status().homeError.includes('ENOTDIR'))
  checker.equal('a broken home lists no projects', store.listProjects().length, 0)
  let writeError
  try {
    await store.persist()
  } catch (error) {
    writeError = error
  }
  checker.check('a write on a broken home fails with an actionable message', writeError !== undefined && writeError.message.includes('make it writable or point DSH_HOME elsewhere'))
  checker.check('the write failure is not a bare errno string', writeError !== undefined && !writeError.message.startsWith('ENOTDIR'))
}

// --- one instance, concurrent loads ---------------------------------------
{
  // The panel mounts with `void store.load()` and the first request calls
  // `load()` again; both used to run the whole body, appending the recovery
  // note twice and reading every file twice.
  const home = await freshHome()
  await mkdir(home, { recursive: true })
  const registryFile = join(home, 'registry.json')
  await writeFile(
    registryFile,
    JSON.stringify({ projects: { 'stuck-3': { id: 'stuck-3', name: 'Stuck', root: join(home, 'stuck'), status: 'indexing' } } }),
    'utf8',
  )
  await chmod(registryFile, 0o444)
  const store = new LoomStore(home)
  await Promise.all([store.load(), store.load(), store.load()])
  const note = store.status().recovery
  checker.equal('concurrent loads append the note once', (note.match(/could not be written back/g) ?? []).length, 1)
  await store.load()
  checker.equal('a later load does not append it again', (store.status().recovery.match(/could not be written back/g) ?? []).length, 1)
  await chmod(registryFile, 0o666)
}

// --- concurrency ----------------------------------------------------------
{
  const home = await freshHome()
  const store = new LoomStore(home)
  await store.load()
  await store.upsertProject({ id: 'busy-1', name: 'Busy', root: join(home, 'busy') })
  await Promise.all(
    Array.from({ length: 25 }, (_value, index) => store.patchProject('busy-1', { files: index + 1 })),
  )
  const entry = store.getProject('busy-1')
  checker.equal('serialised writes end on the last value', entry.files, 25)
  const raw = JSON.parse(await readFile(store.registryPath, 'utf8'))
  checker.equal('the registry on disk is valid JSON', raw.projects['busy-1'].files, 25)
  const temp = (await readdir(home)).filter((name) => name.includes('.tmp-'))
  checker.equal('concurrent writes leave no temp files', temp.length, 0)
}

for (const root of roots) await rm(root, { recursive: true, force: true })

const failures = checker.failures
if (failures.length > 0) {
  console.error(`store: ${failures.length} check(s) failed`)
  for (const failure of failures) console.error(`  - ${failure.label}${failure.detail ? ` (${failure.detail})` : ''}`)
  process.exit(1)
}
console.log(`store: ${checker.passed} checks passed`)
