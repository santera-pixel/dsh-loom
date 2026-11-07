// Smoke test: mount the real host module against a fake context, index a temp
// repository through the actual HTTP handler, and read the graph back.
//
// Everything runs against a throwaway DSH_HOME and a throwaway repository, so a
// failure here can never touch the user's own Loom store.

import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createChecker, createFakeCtx, callRoute, waitFor } from './harness.mjs'

const ALLOWED_TOKENS = new Set([
  '--dsw-alias-bg-base',
  '--dsw-alias-bg-layer-1',
  '--dsw-alias-bg-layer-2',
  '--dsw-alias-bg-overlay',
  '--dsw-alias-border-l1',
  '--dsw-alias-border-l2',
  '--dsw-alias-brand-primary',
  '--dsw-alias-label-primary',
  '--dsw-alias-label-secondary',
  '--dsw-alias-state-error-primary',
  '--dsw-alias-state-idle-primary',
  '--dsw-alias-state-success-primary',
  '--dsw-alias-state-warn-primary',
  '--dsw-specific-sidebar-fill',
])

async function makeFixture() {
  const root = await mkdtemp(join(tmpdir(), 'loom-repo-'))
  await mkdir(join(root, 'src'), { recursive: true })
  await mkdir(join(root, 'docs'), { recursive: true })
  await writeFile(
    join(root, 'src', 'b.js'),
    [
      'export function helper(value) {',
      '  return value * 2',
      '}',
      '',
      'export function other() {',
      '  return helper(1)',
      '}',
      '',
    ].join('\n'),
  )
  await writeFile(
    join(root, 'src', 'a.js'),
    [
      "import { helper } from './b.js'",
      '',
      'export class Wizard {',
      '  cast(spell) {',
      '    return helper(spell)',
      '  }',
      '}',
      '',
      'export function castAll(list) {',
      '  return list.map((spell) => helper(spell))',
      '}',
      '',
    ].join('\n'),
  )
  await writeFile(join(root, 'docs', 'guide.md'), '# Guide\n\n## Casting\n\nSee [the source](../src/a.js).\n')
  await writeFile(join(root, 'package.json'), JSON.stringify({ name: 'fixture', version: '1.0.0' }, null, 2))
  return root
}

async function main() {
  const checker = createChecker()
  const tempHome = await mkdtemp(join(tmpdir(), 'loom-home-'))
  const repoRoot = await makeFixture()
  process.env.DSH_HOME = tempHome

  const host = await import('../lib/index.js')
  const fake = createFakeCtx()

  try {
    checker.equal('exports name', host.name, 'dsh-loom')
    checker.check('injects webServer + tools', Array.isArray(host.inject) && host.inject.includes('webServer') && host.inject.includes('tools'), JSON.stringify(host.inject))
    checker.equal('apply is a function', typeof host.apply, 'function')
    if (typeof host.apply !== 'function') throw new Error('cannot continue without apply')

    host.apply(fake.ctx)

    const route = fake.route()
    checker.check('prefix route mounted', route !== undefined && route.path === '/dsh-loom', route ? route.path : 'none')
    checker.equal('eighteen tool registrations (17 canonical + trace_call_path alias)', fake.tools.length, 18)
    const toolNames = fake.tools.map((entry) => entry.value.definition.name).sort()
    checker.equal(
      'tool names',
      toolNames.join(','),
      'check_index_coverage,compare_graphs,delete_project,detect_changes,get_architecture,get_code_snippet,get_file_outline,get_graph_schema,index_repository,index_status,ingest_traces,list_projects,manage_adr,query_graph,search_code,search_graph,trace_call_path,trace_path',
    )
    const traceDefinition = fake.tools.find((entry) => entry.value.definition.name === 'trace_path')
    const aliasDefinition = fake.tools.find((entry) => entry.value.definition.name === 'trace_call_path')
    checker.check(
      'trace_call_path takes the same arguments as trace_path',
      traceDefinition !== undefined && aliasDefinition !== undefined
        && JSON.stringify(aliasDefinition.value.definition.parameters) === JSON.stringify(traceDefinition.value.definition.parameters),
    )
    if (route === undefined) throw new Error('cannot continue without the route')

    const health = await callRoute(route.handler, { method: 'GET', url: '/dsh-loom/health' })
    checker.equal('health status', health.status, 200)
    checker.equal('health product', health.json && health.json.product, 'dsh-loom')

    const emptyStatus = await callRoute(route.handler, { method: 'GET', url: '/dsh-loom/status' })
    checker.equal('status ok', emptyStatus.status, 200)
    checker.equal('status starts empty', Array.isArray(emptyStatus.json.projects) ? emptyStatus.json.projects.length : -1, 0)
    checker.check('store home under DSH_HOME', typeof emptyStatus.json.home === 'string' && emptyStatus.json.home.startsWith(tempHome), emptyStatus.json.home)

    const unknown = await callRoute(route.handler, { method: 'GET', url: '/dsh-loom/projects/nope' })
    checker.equal('unknown project is 404', unknown.status, 404)
    checker.equal('unknown project code', unknown.json && unknown.json.code, 'unknown_project')

    const started = await callRoute(route.handler, { method: 'POST', url: '/dsh-loom/projects/index', body: { root: repoRoot, name: 'smoke' } })
    checker.equal('index accepted', started.status, 202)
    const projectId = started.json && started.json.project && started.json.project.id
    checker.check('project id returned', typeof projectId === 'string' && projectId.length > 0, String(projectId))
    if (typeof projectId !== 'string') throw new Error('cannot continue without a project id')

    const ready = await waitFor(async () => {
      const reply = await callRoute(route.handler, { method: 'GET', url: `/dsh-loom/projects/${projectId}` })
      if (reply.status !== 200) return false
      const project = reply.json.project
      if (project.status === 'error') throw new Error(`index failed: ${project.error}`)
      return project.status === 'idle' && project.nodes > 0 ? reply.json : false
    })

    checker.check('project ready with nodes', ready.stats.nodes > 0, JSON.stringify(ready.stats && ready.stats.nodes))
    checker.equal('project name', ready.project.name, 'smoke')
    checker.check('language counted', ready.project.languages && ready.project.languages.javascript >= 2, JSON.stringify(ready.project.languages))
    checker.check('schema ships labels', Array.isArray(ready.schema.labels) && ready.schema.labels.includes('Function'), 'missing labels')

    const graph = await callRoute(route.handler, { method: 'GET', url: `/dsh-loom/projects/${projectId}/graph?limit=500` })
    checker.equal('graph ok', graph.status, 200)
    const labels = new Set(graph.json.nodes.map((node) => node.label))
    checker.check('graph has File nodes', labels.has('File'))
    checker.check('graph has Function nodes', labels.has('Function'))
    checker.check('graph has call edges', graph.json.edges.some((edge) => edge.type === 'CALLS'), `${graph.json.edges.length} edges`)
    const callEdge = graph.json.edges.find((edge) => edge.type === 'CALLS')
    checker.check('call edge links two nodes', callEdge !== undefined && callEdge.from !== callEdge.to, JSON.stringify(callEdge))

    const outline = await callRoute(route.handler, { method: 'GET', url: `/dsh-loom/projects/${projectId}/outline?file=src/a.js` })
    checker.equal('outline ok', outline.status, 200)
    const symbolNames = outline.json.symbols.map((node) => node.name)
    checker.check('outline has the class', symbolNames.includes('Wizard'), symbolNames.join(','))
    checker.check('outline has the method', symbolNames.includes('cast'), symbolNames.join(','))
    checker.check('outline has the function', symbolNames.includes('castAll'), symbolNames.join(','))

    const search = await callRoute(route.handler, { method: 'GET', url: `/dsh-loom/projects/${projectId}/search?q=helper` })
    checker.equal('search ok', search.status, 200)
    checker.check('search finds helper', search.json.results.some((node) => node.name === 'helper'), search.json.results.length)

    const toolList = fake.tool('list_projects')
    const listed = await toolList.execute({ detail: 'stats' }, {})
    const rendered = toolList.output.render({}, listed)
    const text = Array.isArray(rendered) && rendered[0] ? rendered[0].text : ''
    checker.check('tool render mentions project', text.includes('smoke'), text.slice(0, 120))
    checker.check('tool render is text blocks', Array.isArray(rendered) && rendered[0].type === 'text')

    const toolSchema = fake.tool('get_graph_schema')
    const schemaValue = await toolSchema.execute({}, {})
    const schemaText = toolSchema.output.render({}, schemaValue)[0].text
    checker.check('schema tool lists labels', schemaText.includes('Function') && schemaText.includes('CALLS'), schemaText.slice(0, 120))

    const builtIndex = await readFile(new URL('../lib/index.js', import.meta.url), 'utf8')
    const builtClient = await readFile(new URL('../lib/client.js', import.meta.url), 'utf8')
    checker.check('host bundle imports no @deepseek-ai package', !/^import[^\n]*@deepseek-ai/m.test(builtIndex))
    checker.check('client bundle wrapped for the module loader', builtClient.includes('__ModuleLoader__') && builtClient.includes("id: 'dsh-loom'"))
    const usedTokens = new Set(builtClient.match(/--dsw-[a-z0-9-]+/g) || [])
    const strayTokens = [...usedTokens].filter((token) => !ALLOWED_TOKENS.has(token))
    checker.check('client only uses theme tokens', strayTokens.length === 0, strayTokens.join(','))

    const clientStat = await stat(new URL('../lib/client.js', import.meta.url))
    checker.check('client bundle is non-trivial', clientStat.size > 4000, `${clientStat.size} bytes`)

    const settings = await callRoute(route.handler, { method: 'POST', url: '/dsh-loom/settings', body: { maxFiles: 12, excludes: ['vendor/**'] } })
    checker.equal('settings saved', settings.status, 200)
    checker.equal('settings maxFiles applied', settings.json.settings.maxFiles, 12)
    checker.check('settings excludes applied', settings.json.settings.excludes.includes('vendor/**'), JSON.stringify(settings.json.settings.excludes))

    const deleted = await callRoute(route.handler, { method: 'POST', url: `/dsh-loom/projects/${projectId}/delete` })
    checker.equal('delete ok', deleted.status, 200)
    const afterDelete = await callRoute(route.handler, { method: 'GET', url: '/dsh-loom/status' })
    checker.equal('project gone after delete', afterDelete.json.projects.length, 0)

    fake.disposeAll()
    checker.check('route disposed', fake.routes.every((entry) => entry.disposed === true))
    checker.check('tools disposed', fake.tools.every((entry) => entry.disposed === true))
  } finally {
    await rm(tempHome, { recursive: true, force: true }).catch(() => {})
    await rm(repoRoot, { recursive: true, force: true }).catch(() => {})
  }

  if (checker.failures.length > 0) {
    console.error(`\n${checker.failures.length} check(s) failed:`)
    for (const failure of checker.failures) console.error(` - ${failure.label}${failure.detail ? `: ${failure.detail}` : ''}`)
    assert.fail(`${checker.failures.length} check(s) failed`)
  }
  console.log(`smoke: ${checker.passed} checks passed`)
}

main().catch((error) => {
  console.error(error && error.stack ? error.stack : error)
  process.exitCode = 1
})
