// Battle harness: real repositories, determinism, concurrency, and measurements.
// Not part of `npm test` (it indexes tens of megabytes); run it deliberately:
//
//   node scripts/battle.mjs [repo...]
//
// Every number it prints is measured in the run, never estimated.

import { createHash } from 'node:crypto'
import { readFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { internals } from '../lib/index.js'

const REPOS = process.argv.slice(2)
const DEFAULT_REPOS = [
  'D:/Pi-Project/CodeBasePlugin',
  'C:/Users/Santera/Documents/deepseek-harness/default-workspace/dsh-scriptorium',
  'D:/Pi-Project/_cbm-ref',
]

const SETTINGS = {
  maxFiles: 6000,
  maxNodes: 400000,
  maxFileSizeKb: 512,
  includeHidden: false,
  indexTests: true,
  excludes: ['**/node_modules/**', '**/.git/**', '**/dist/**', '**/build/**', '**/docs/images/**'],
}

const rssMb = () => Math.round(process.memoryUsage().rss / 1048576)
const sha = (value) => createHash('sha1').update(value).digest('hex').slice(0, 16)

async function indexOnce(root, projectId) {
  const startedAt = Date.now()
  const project = { id: projectId, name: projectId, root }
  const walk = await internals.walkRepository({ root, settings: SETTINGS })
  const walkedAt = Date.now()
  const extracts = new Map()
  let bytes = 0
  for (const file of walk.files) {
    try {
      const text = await readFile(file.abs, 'utf8')
      bytes += Buffer.byteLength(text)
      extracts.set(file.rel, internals.extractSource(text, file.rel, file.language))
    } catch {
      // a file that vanished mid-walk is not a failure
    }
  }
  const extractedAt = Date.now()
  const built = internals.buildGraph({ project, files: walk.files, directories: walk.directories, extracts, settings: SETTINGS })
  const finishedAt = Date.now()
  const graph = built.graph.toJSON()
  const digest = sha(JSON.stringify({ nodes: graph.nodes, edges: graph.edges }))
  return {
    projectId,
    files: walk.files.length,
    truncated: walk.truncated,
    skipped: walk.skipped.length,
    megabytes: Math.round((bytes / 1048576) * 10) / 10,
    nodes: built.graph.nodes.size,
    edges: built.graph.edges.size,
    symbols: built.graph.stats().symbols,
    walkMs: walkedAt - startedAt,
    extractMs: extractedAt - walkedAt,
    linkMs: finishedAt - extractedAt,
    totalMs: finishedAt - startedAt,
    unresolvedImports: built.report.unresolvedImports.length,
    extractorErrors: built.report.extractorErrors.length,
    digest,
  }
}

async function concurrencyProbe(home) {
  process.env.DSH_HOME = home
  const store = new internals.LoomStore()
  await store.load()
  const root = REPOS[0] ?? DEFAULT_REPOS[0]
  const first = await internals.startIndex(store, { root, name: 'race' })
  const second = await internals.startIndex(store, { root, name: 'race' })
  const projectId = first.project.id
  await internals.waitForIndex(store, projectId)
  await internals.waitForIndex(store, projectId)
  const entries = store.listProjects().filter((entry) => entry.name === 'race')
  const graph = await store.readGraph(entries[0].id)
  return {
    runs: [first?.run?.id, second?.run?.id].filter(Boolean).length,
    sameProject: first.project.id === second.project.id,
    projectEntries: entries.length,
    graphNodes: graph === undefined ? 0 : graph.nodes.size,
    status: entries[0].status,
    registryParses: store.registry?.projects !== undefined,
  }
}

const repos = REPOS.length > 0 ? REPOS : DEFAULT_REPOS
const home = await mkdtemp(join(tmpdir(), 'loom-battle-home-'))
const rows = []
try {
  for (const [index, root] of repos.entries()) {
    const before = rssMb()
    const row = await indexOnce(root, `battle-${index}`)
    rows.push({ ...row, rssBeforeMb: before, rssAfterMb: rssMb() })
    console.log(`${root}: ${JSON.stringify(row)}`)
  }

  // Determinism: the same inputs must produce the same graph, byte for byte.
  const first = await indexOnce(repos[0], 'determinism')
  const second = await indexOnce(repos[0], 'determinism')
  console.log(`determinism: ${first.digest === second.digest ? 'identical' : 'DIFFERENT'} (${first.digest} vs ${second.digest})`)

  const race = await concurrencyProbe(home)
  console.log(`concurrency: ${JSON.stringify(race)}`)

  const summary = {
    repos: rows.length,
    totalFiles: rows.reduce((sum, row) => sum + row.files, 0),
    totalNodes: rows.reduce((sum, row) => sum + row.nodes, 0),
    totalEdges: rows.reduce((sum, row) => sum + row.edges, 0),
    totalMs: rows.reduce((sum, row) => sum + row.totalMs, 0),
    filesPerSecond: Math.round((rows.reduce((sum, row) => sum + row.files, 0) / (rows.reduce((sum, row) => sum + row.totalMs, 0) / 1000)) * 10) / 10,
    extractorErrors: rows.reduce((sum, row) => sum + row.extractorErrors, 0),
    peakRssMb: rssMb(),
    determinism: first.digest === second.digest,
    concurrency: race,
  }
  console.log(`summary: ${JSON.stringify(summary)}`)
} finally {
  await rm(home, { recursive: true, force: true })
}
