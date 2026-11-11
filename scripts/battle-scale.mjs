// Scale battle: the two trees that decide whether 1.5 is honest.
//
//   1. A 100,000-file tree: the walk must stop at the cap with a warning, and
//      the preview must say so before the user commits.
//   2. A 20,000-node project: inspect, index, graph and search measured end to
//      end through the real HTTP routes, not through internals.
//
// Run with: node scripts/battle-scale.mjs [--keep]
// Numbers are printed as a table and written to docs/BATTLE-1.5.md by hand.

import { mkdtemp, mkdir, writeFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createFakeCtx, callRoute, waitFor } from '../tests/harness.mjs'

const keep = process.argv.includes('--keep')
const only = (process.argv.find((arg) => arg.startsWith('--only=')) ?? '').slice('--only='.length)
const base = await mkdtemp(join(tmpdir(), 'loom-scale-'))
const home = await mkdtemp(join(tmpdir(), 'loom-scale-home-'))
process.env.DSH_HOME = home
process.env.DSH_LOOM_VERSION = 'scale'

const fake = createFakeCtx()
const host = await import('../lib/index.js')
host.apply(fake.ctx)
const route = fake.route()
const post = (url, body) => callRoute(route.handler, { method: 'POST', url, body })
const get = (url) => callRoute(route.handler, { method: 'GET', url })

const rows = []
const record = (label, value, note = '') => {
  rows.push({ label, value, note })
  console.log(`${label.padEnd(46)} ${String(value).padStart(10)}  ${note}`)
}

async function indexAndWait(root, settings) {
  const started = Date.now()
  const accepted = await post('/dsh-loom/projects/index', settings === undefined ? { root } : { root, settings })
  if (accepted.status !== 202) throw new Error(`index refused: ${accepted.status} ${accepted.text.slice(0, 200)}`)
  const id = accepted.json.project.id
  const settled = await waitFor(async () => {
    const status = await get(`/dsh-loom/projects/${encodeURIComponent(id)}`)
    const phase = status.json.run?.phase
    return phase !== undefined && ['done', 'failed', 'cancelled'].includes(phase) ? status.json : undefined
  }, { timeoutMs: 600000, intervalMs: 250 })
  return { id, settled, elapsed: Date.now() - started }
}

try {
  await get('/dsh-loom/health')

  // ------------------------------------------------- 100k-file tree ---
  if (only === '' || only === '100k') {
    const root = join(base, 'hundred-k')
    const started = Date.now()
    for (let folder = 0; folder < 100; folder += 1) {
      const dir = join(root, `pkg${String(folder).padStart(3, '0')}`)
      await mkdir(dir, { recursive: true })
      for (let file = 0; file < 1000; file += 1) {
        await writeFile(join(dir, `f${String(file).padStart(4, '0')}.js`), `export const v${file} = ${file}\n`, 'utf8')
      }
    }
    record('100k tree: files written', 100000, `${Date.now() - started} ms to create`)

    const inspectStarted = Date.now()
    const inspect = await get(`/dsh-loom/projects/inspect?root=${encodeURIComponent(root)}`)
    record('100k tree: preview took', `${Date.now() - inspectStarted} ms`, `counted ${inspect.json.fileCount}`)
    record('100k tree: preview truncation', inspect.json.truncateReason || 'none', (inspect.json.warnings ?? []).join(' / '))

    const result = await indexAndWait(root)
    const project = result.settled.project
    record('100k tree: index took', `${result.elapsed} ms`, `phase ${result.settled.run.phase}`)
    record('100k tree: files indexed', project.files, `truncated=${project.truncated}`)
    record('100k tree: nodes / edges', `${project.nodes} / ${project.edges}`, '')
    record('100k tree: warnings', (project.warnings ?? []).length, (project.warnings ?? [])[0] ?? '')
    record('100k tree: skipped entries kept', (project.skipped ?? []).length, '')
  }

  // ------------------------------------------------ 20k-node project ---
  if (only === '' || only === '20k') {
    const root = join(base, 'twenty-k')
    const started = Date.now()
    // 2,000 files x 10 symbols = 20,000 nodes, plus imports so edges exist.
    for (let folder = 0; folder < 40; folder += 1) {
      const dir = join(root, `mod${String(folder).padStart(2, '0')}`)
      await mkdir(dir, { recursive: true })
      for (let file = 0; file < 50; file += 1) {
        const index = folder * 50 + file
        const next = (index + 1) % 2000
        const nextFolder = Math.floor(next / 50)
        const nextFile = next % 50
        const lines = [`import { fn${next}_0 } from '../mod${String(nextFolder).padStart(2, '0')}/file${String(nextFile).padStart(2, '0')}.js'`]
        for (let symbol = 0; symbol < 10; symbol += 1) {
          lines.push(`export function fn${index}_${symbol}(value) {`)
          lines.push(`  return value + ${symbol}`)
          lines.push('}')
        }
        lines.push(`export const uses = () => fn${next}_0(1)`)
        await writeFile(join(dir, `file${String(file).padStart(2, '0')}.js`), `${lines.join('\n')}\n`, 'utf8')
      }
    }
    record('20k tree: files written', 2000, `${Date.now() - started} ms to create`)

    const inspectStarted = Date.now()
    const inspect = await get(`/dsh-loom/projects/inspect?root=${encodeURIComponent(root)}`)
    record('20k tree: preview took', `${Date.now() - inspectStarted} ms`, `counted ${inspect.json.fileCount} files`)

    const result = await indexAndWait(root)
    const project = result.settled.project
    record('20k tree: index took', `${result.elapsed} ms`, `phase ${result.settled.run.phase}`)
    record('20k tree: nodes / edges', `${project.nodes} / ${project.edges}`, `files ${project.files}`)

    const graphStarted = Date.now()
    const graph = await get(`/dsh-loom/projects/${encodeURIComponent(result.id)}/graph?limit=700`)
    record('20k tree: graph slice (700) took', `${Date.now() - graphStarted} ms`, `${graph.json.nodes?.length ?? 0} nodes returned`)

    const fullStarted = Date.now()
    const full = await get(`/dsh-loom/projects/${encodeURIComponent(result.id)}/graph?limit=20000`)
    record('20k tree: full graph took', `${Date.now() - fullStarted} ms`, `${full.json.nodes?.length ?? 0} nodes returned`)

    const searchStarted = Date.now()
    const search = await get(`/dsh-loom/projects/${encodeURIComponent(result.id)}/search?q=fn1999_7`)
    record('20k tree: search took', `${Date.now() - searchStarted} ms`, `${search.json.results?.length ?? 0} hits, scanned ${search.json.scanned ?? '?'}`)

    const outlineStarted = Date.now()
    const outline = await get(`/dsh-loom/projects/${encodeURIComponent(result.id)}/outline?file=${encodeURIComponent('mod39/file49.js')}`)
    record('20k tree: outline took', `${Date.now() - outlineStarted} ms`, `${outline.json.symbols?.length ?? 0} symbols`)

    const cypherStarted = Date.now()
    const cypher = await post(`/dsh-loom/projects/${encodeURIComponent(result.id)}/cypher`, { cypher: 'MATCH (n:Function) RETURN n.name LIMIT 5' })
    record('20k tree: cypher took', `${Date.now() - cypherStarted} ms`, `${cypher.json.rows?.length ?? 0} rows`)

    const disk = await stat(join(home, 'dsh-loom', 'projects', result.id, 'graph.json')).catch(() => undefined)
    record('20k tree: graph.json size', disk === undefined ? 'n/a' : `${(disk.size / 1024 / 1024).toFixed(2)} MB`, '')
  }
} finally {
  if (!keep) {
    await rm(base, { recursive: true, force: true }).catch(() => undefined)
    await rm(home, { recursive: true, force: true }).catch(() => undefined)
  } else {
    console.log(`kept: ${base}`)
    console.log(`kept: ${home}`)
  }
  fake.disposeAll()
}

console.log('')
console.log(`${rows.length} measurements`)
