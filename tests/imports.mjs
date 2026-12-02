// Import resolution: the three ways a specifier can name something, driven
// through a real index run rather than by calling the resolver directly.
//
// A tsconfig `paths` alias must land on the local file it names, a directory
// import must land on that directory's index file, and a bare specifier that
// matches nothing local must become an external Package node instead of a
// dangling edge.

import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createFakeCtx, callRoute, createChecker, waitFor } from './harness.mjs'

const checker = createChecker()
const base = await mkdtemp(join(tmpdir(), 'loom-imports-'))
const home = await mkdtemp(join(tmpdir(), 'loom-imports-home-'))
process.env.DSH_HOME = home
process.env.DSH_LOOM_VERSION = 'test'

const root = join(base, 'aliasrepo')
await mkdir(join(root, 'src', 'lib'), { recursive: true })
await mkdir(join(root, 'src', 'widget'), { recursive: true })

await writeFile(
  join(root, 'tsconfig.json'),
  JSON.stringify({ compilerOptions: { baseUrl: '.', paths: { '@app/*': ['src/*'] } } }, null, 2),
  'utf8',
)
await writeFile(
  join(root, 'src', 'app.ts'),
  [
    "import { helper } from '@app/lib/helper'",
    "import { widget } from './widget'",
    "import express from 'express'",
    '',
    'export function run(): number {',
    '  return helper() + widget()',
    '}',
    '',
  ].join('\n'),
  'utf8',
)
await writeFile(join(root, 'src', 'lib', 'helper.ts'), 'export function helper(): number {\n  return 1\n}\n', 'utf8')
await writeFile(join(root, 'src', 'widget', 'index.ts'), 'export function widget(): number {\n  return 2\n}\n', 'utf8')

const fake = createFakeCtx()
const host = await import('../lib/index.js')
host.apply(fake.ctx)
const route = fake.route()
const get = (url) => callRoute(route.handler, { method: 'GET', url })

try {
  await get('/dsh-loom/health')
  const accepted = await callRoute(route.handler, { method: 'POST', url: '/dsh-loom/projects/index', body: { root } })
  checker.equal('the fixture indexes', accepted.status, 202)
  const projectId = accepted.json.project?.id ?? ''
  const done = await waitFor(async () => {
    const status = await get(`/dsh-loom/projects/${encodeURIComponent(projectId)}`)
    return status.json.run !== null && ['done', 'failed', 'cancelled'].includes(status.json.run.phase) ? status.json : undefined
  })
  checker.check('the run finishes', done.run.phase === 'done', `${done.run.phase}: ${done.run.error ?? ''}`)

  const slice = await get(`/dsh-loom/projects/${encodeURIComponent(projectId)}/graph?limit=20000`)
  const nodes = slice.json.nodes ?? []
  const edges = slice.json.edges ?? []
  const byFile = (file) => nodes.find((node) => node.label === 'File' && node.file === file)
  const app = byFile('src/app.ts')
  const helper = byFile('src/lib/helper.ts')
  const widget = byFile('src/widget/index.ts')
  checker.check('the fixture files are all indexed', app !== undefined && helper !== undefined && widget !== undefined, `${nodes.filter((n) => n.label === 'File').map((n) => n.file).join(', ')}`)

  const importsOf = (node) => edges.filter((edge) => edge.type === 'IMPORTS' && edge.from === node.id)
  const targetsOf = (node) => importsOf(node).map((edge) => nodes.find((entry) => entry.id === edge.to)).filter(Boolean)

  const appTargets = targetsOf(app)
  checker.check(
    'a tsconfig paths alias resolves to the local file it names',
    appTargets.some((node) => node.id === helper.id),
    appTargets.map((node) => `${node.label}:${node.file || node.name}`).join(', '),
  )
  checker.check(
    'a directory import resolves to that directory index file',
    appTargets.some((node) => node.id === widget.id),
    appTargets.map((node) => `${node.label}:${node.file || node.name}`).join(', '),
  )
  const external = appTargets.find((node) => node.label === 'Package' && node.name === 'express')
  checker.check('a bare specifier becomes an external Package node', external !== undefined && external.props?.external === true, JSON.stringify(appTargets.map((node) => node.label)))
  // `@app/lib/helper` is not a relative specifier, so the only route to the
  // local file is the alias table: reaching it proves the alias pass ran.
  checker.check(
    'the alias target is reached through the alias table, not a relative path',
    !appTargets.some((node) => node.label === 'Package' && node.name === '@app/lib/helper'),
    appTargets.map((node) => `${node.label}:${node.name}`).join(', '),
  )
  checker.check(
    'no import edge dangles',
    importsOf(app).every((edge) => nodes.some((node) => node.id === edge.to)),
    `${importsOf(app).length} edges`,
  )
} finally {
  await new Promise((resolve) => setTimeout(resolve, 50))
}

console.log(`imports: ${checker.passed} checks passed`)
if (checker.failures.length > 0) {
  for (const failure of checker.failures) console.error(`  FAIL ${failure.label}${failure.detail ? `, ${failure.detail}` : ''}`)
  process.exit(1)
}
