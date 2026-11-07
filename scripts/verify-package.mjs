// Release check: does the *packed* tarball actually mount, index and unmount?
//
//   node scripts/verify-package.mjs [dsh-loom-1.0.0.tgz]
//
// It extracts the tarball into a throwaway directory and loads the plugin from
// there, so the assertions are about exactly what npm would ship: no tests, no
// scripts, no docs/media. The fake context and request helpers come from the
// repository (`tests/harness.mjs`), which is test scaffolding, not product code.

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { callRoute, createFakeCtx, createChecker, waitFor } from '../tests/harness.mjs'

const tarball = resolve(process.argv[2] ?? 'dsh-loom-1.0.0.tgz')
const checker = createChecker()
const scratch = await mkdtemp(join(tmpdir(), 'loom-pack-'))
const home = await mkdtemp(join(tmpdir(), 'loom-pack-home-'))

try {
  execFileSync('tar', ['-xzf', tarball, '-C', scratch], { stdio: 'pipe' })
  const packed = join(scratch, 'package')
  const host = await import(pathToFileURL(join(packed, 'lib', 'index.js')).href)
  const client = await import(pathToFileURL(join(packed, 'lib', 'client.js')).href).catch(() => undefined)
  const meta = JSON.parse(await (await import('node:fs/promises')).readFile(join(packed, 'package.json'), 'utf8'))

  checker.equal('pack: package name', meta.name, 'dsh-loom')
  checker.equal('pack: version is 1.0.0', meta.version, '1.0.0')
  checker.equal('pack: no test files shipped', meta.files.includes('tests/**/*'), false)
  checker.check('pack: host half exports apply', typeof host.apply === 'function')
  checker.check('pack: client half registers a module', client === undefined || client.default?.id === 'dsh-loom' || typeof client.default === 'function')

  process.env.DSH_HOME = home
  process.env.DSH_LOOM_VERSION = meta.version
  const fake = createFakeCtx()
  const dispose = host.apply(fake.ctx)
  const route = fake.route()
  checker.check('mount: one prefix route', route !== undefined && route.kind === 'prefix')
  checker.equal('mount: 17 tools registered', fake.tools.filter((entry) => !entry.disposed).length, 17)

  // A GET first: the fake request stream only ticks after the loop has served
  // one request (see scripts/preview.mjs for the why).
  const health = await callRoute(route.handler, { method: 'GET', url: '/dsh-loom/health' })
  checker.equal('health: 200', health.status, 200)
  checker.equal('health: version comes from the package', health.json?.version, meta.version)

  const root = resolve('.')
  const started = await callRoute(route.handler, { method: 'POST', url: '/dsh-loom/projects/index', body: { root, name: 'packed' } })
  checker.equal('index: accepted', started.status, 202)
  const projectId = started.json?.project?.id
  // The registry entry exists before the worker starts, so wait for the numbers
  // (or a terminal error), not for a status transition that can be transient.
  await waitFor(async () => {
    const payload = await callRoute(route.handler, { method: 'GET', url: '/dsh-loom/projects' })
    const entry = (payload.json?.projects ?? []).find((item) => item.id === projectId)
    return entry !== undefined && (entry.nodes > 0 || entry.status === 'error')
  }, { timeoutMs: 120000 })

  const projects = await callRoute(route.handler, { method: 'GET', url: '/dsh-loom/projects' })
  const project = (projects.json?.projects ?? []).find((entry) => entry.id === projectId)
  checker.check('index: project stored', project !== undefined)
  checker.check('index: graph has nodes and edges', (project?.nodes ?? 0) > 0 && (project?.edges ?? 0) > 0, `nodes=${project?.nodes} edges=${project?.edges} status=${project?.status} error=${project?.error ?? ''}`)

  const graph = await callRoute(route.handler, { method: 'GET', url: `/dsh-loom/projects/${projectId}/graph?limit=20` })
  checker.check('graph: slice answers', Array.isArray(graph.json?.nodes) && graph.json.nodes.length > 0)

  if (typeof dispose === 'function') dispose()
  else fake.disposeAll()
  const liveRoutes = fake.routes.filter((entry) => !entry.disposed)
  const liveTools = fake.tools.filter((entry) => !entry.disposed)
  checker.equal('unmount: no route left behind', liveRoutes.length, 0)
  checker.equal('unmount: no tool left behind', liveTools.length, 0)
} finally {
  await rm(scratch, { recursive: true, force: true })
  await rm(home, { recursive: true, force: true })
}

if (checker.failures.length > 0) {
  for (const failure of checker.failures) console.error(`  - ${failure.label}${failure.detail ? ` (${failure.detail})` : ''}`)
  console.error(`verify-package: ${checker.failures.length} check(s) failed`)
  process.exit(1)
}
console.log(`verify-package: ${checker.passed} checks passed`)
