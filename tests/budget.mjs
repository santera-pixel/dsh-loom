// Timed budgets for the three read-path tools: trace_path, detect_changes and
// compare_graphs run mid-conversation, so their cost lands on every turn.

import { mkdtemp, mkdir, writeFile, rm, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

import { createFakeCtx, callRoute, createChecker, waitFor } from './harness.mjs'

const runGit = promisify(execFile)
const checker = createChecker()
const timings = []

// Measured here (best of three, 2,000 files): trace_path 0.2-0.6 ms,
// detect_changes 70-170 ms, compare_graphs 12-29 ms. Budgets sit far above that
// because detect_changes spawns `git diff` and process start dominates it.
const TRACE_BUDGET_MS = 250
const CHANGES_BUDGET_MS = 3000
const COMPARE_BUDGET_MS = 1000

// 20 packages x 100 modules, 3 exported functions each, with cross-package
// imports and calls so trace_path has real multi-hop paths to walk.
const PACKAGES = 20
const FILES_PER_PACKAGE = 100
const FILE_COUNT = PACKAGES * FILES_PER_PACKAGE

const pad = (value, width) => String(value).padStart(width, '0')
const symbolName = (pkg, index, slot) => `fn_${pad(pkg, 2)}_${pad(index, 3)}_${slot}`
const packageDir = (pkg) => `p${pad(pkg, 2)}`
const moduleFile = (pkg, index) => `${packageDir(pkg)}/mod${pad(index, 3)}.js`

/** Sibling and cross-package targets a module imports. */
function linksOf(pkg, index) {
  return {
    sibling: (index + 1) % FILES_PER_PACKAGE,
    foreignPkg: (pkg + 3) % PACKAGES,
    foreignIndex: (index * 7 + 11) % FILES_PER_PACKAGE,
  }
}

function moduleSource(pkg, index) {
  const { sibling, foreignPkg, foreignIndex } = linksOf(pkg, index)
  return [
    `import { ${symbolName(pkg, sibling, 0)} } from './mod${pad(sibling, 3)}.js'`,
    `import { ${symbolName(foreignPkg, foreignIndex, 0)} } from '../${packageDir(foreignPkg)}/mod${pad(foreignIndex, 3)}.js'`,
    '',
    `export function ${symbolName(pkg, index, 0)}(seed) {`,
    `  return ${symbolName(pkg, sibling, 0)}(seed) + ${symbolName(foreignPkg, foreignIndex, 0)}(seed)`,
    '}',
    '',
    `export function ${symbolName(pkg, index, 1)}(seed) {`,
    `  return ${symbolName(pkg, index, 0)}(seed) * 2`,
    '}',
    '',
    `export function ${symbolName(pkg, index, 2)}(seed) {`,
    `  return ${symbolName(pkg, index, 1)}(seed) - 1`,
    '}',
    '',
  ].join('\n')
}

/** Bounded concurrency: 2,000 sequential writes are slow. */
async function writeAll(entries, concurrency = 64) {
  let cursor = 0
  const workers = Array.from({ length: concurrency }, async () => {
    for (;;) {
      const index = cursor
      cursor += 1
      if (index >= entries.length) return
      const entry = entries[index]
      await writeFile(entry.file, entry.text, 'utf8')
    }
  })
  await Promise.all(workers)
}

/** Best of three, after one untimed warm-up call. */
async function bestOfThree(call) {
  await call() // warm: the first call parses the graph file into the store cache
  let best = Infinity
  let value
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const started = process.hrtime.bigint()
    value = await call()
    const elapsed = Number(process.hrtime.bigint() - started) / 1e6
    if (elapsed < best) best = elapsed
  }
  return { ms: best, value }
}

const base = await mkdtemp(join(tmpdir(), 'loom-budget-'))
const home = await mkdtemp(join(tmpdir(), 'loom-budget-home-'))
process.env.DSH_HOME = home
process.env.DSH_LOOM_VERSION = 'test'

const root = join(base, 'budget-fixture')

try {
  const entries = []
  for (let pkg = 0; pkg < PACKAGES; pkg += 1) {
    await mkdir(join(root, packageDir(pkg)), { recursive: true })
    for (let index = 0; index < FILES_PER_PACKAGE; index += 1) {
      entries.push({ file: join(root, moduleFile(pkg, index)), text: moduleSource(pkg, index) })
    }
  }
  await writeAll(entries)
  checker.equal('fixture: files written', entries.length, FILE_COUNT)

  await runGit('git', ['init', '-q'], { cwd: root })
  await runGit('git', ['config', 'user.email', 'budget@example.com'], { cwd: root })
  await runGit('git', ['config', 'user.name', 'Budget'], { cwd: root })
  await runGit('git', ['add', '-A'], { cwd: root })
  await runGit('git', ['commit', '-qm', 'initial'], { cwd: root })

  const fake = createFakeCtx()
  const host = await import('../lib/index.js')
  host.apply(fake.ctx)
  const route = fake.route()
  const get = (url) => callRoute(route.handler, { method: 'GET', url })
  const post = (url, body) => callRoute(route.handler, { method: 'POST', url, body })

  // The fake request emits its body on nextTick, so the first call must be a
  // GET: it lets store.load() finish before a body is expected.
  await get('/dsh-loom/health')

  const indexProject = async (body) => {
    const accepted = await post('/dsh-loom/projects/index', body)
    checker.equal(`index: ${body.name ?? 'fixture'} accepted`, accepted.status, 202)
    const projectId = accepted.json.project?.id ?? ''
    const done = await waitFor(
      async () => {
        const status = await get(`/dsh-loom/projects/${encodeURIComponent(projectId)}`)
        const phase = status.json?.run?.phase
        return phase !== undefined && ['done', 'failed', 'cancelled'].includes(phase) ? status.json : undefined
      },
      { timeoutMs: 180000, intervalMs: 100 },
    )
    checker.check(`index: ${body.name ?? 'fixture'} completes`, done.run.phase === 'done', `${done.run.phase}: ${done.run.error ?? ''}`)
    return { projectId, done }
  }

  const before = await indexProject({ root, name: 'budget-before' })
  const beforeProject = before.done.project
  checker.check(
    `index: the whole fixture is indexed (${beforeProject.files} files, ${beforeProject.nodes} nodes, ${beforeProject.edges} edges)`,
    beforeProject.files >= FILE_COUNT && beforeProject.nodes > FILE_COUNT * 3,
    `${beforeProject.files} files, ${beforeProject.nodes} nodes, ${beforeProject.edges} edges`,
  )

  const traceTool = fake.tool('trace_path')
  const traceFrom = symbolName(0, 0, 2)
  const traceTo = symbolName(3, 11, 0) // reached through fn_00_000_0, 3 hops away
  const trace = await bestOfThree(() =>
    traceTool.execute({ project: before.projectId, from: traceFrom, to: traceTo, depth: 6 }, {}),
  )
  const tracePaths = trace.value?.paths ?? []
  checker.check(
    `trace_path: finds a real ${tracePaths.length > 0 ? tracePaths[0].nodes.length - 1 : 0}-hop path (${traceFrom} -> ${traceTo})`,
    tracePaths.length > 0 && tracePaths[0].nodes.length >= 4,
    trace.value?.error ?? `${tracePaths.length} path(s)`,
  )
  checker.check(
    `trace_path: 3-hop path over ${FILE_COUNT.toLocaleString('en-US')} files in < ${TRACE_BUDGET_MS} ms (best of 3: ${trace.ms.toFixed(1)} ms)`,
    trace.ms < TRACE_BUDGET_MS,
    `measured ${trace.ms.toFixed(1)} ms, budget ${TRACE_BUDGET_MS} ms`,
  )
  timings.push(`trace_path ${trace.ms.toFixed(1)} ms`)

  // Churn for both diff tools: appended functions and new files (added nodes),
  // a shifted file (moved nodes), deleted files (removed nodes) and body edits
  // (changed symbols, which need a hunk overlapping the symbol's line range).
  const appended = []
  for (let index = 0; index < 12; index += 1) {
    appended.push({
      file: join(root, moduleFile(1, index)),
      text: `${moduleSource(1, index)}export function ${symbolName(1, index, 3)}(seed) {\n  return ${symbolName(1, index, 2)}(seed) + 1\n}\n`,
    })
  }
  await writeAll(appended)

  const shifted = []
  for (let index = 0; index < 8; index += 1) {
    shifted.push({
      file: join(root, moduleFile(2, index)),
      text: `// shifted by the budget fixture\n${moduleSource(2, index)}`,
    })
  }
  await writeAll(shifted)

  const edited = []
  for (let index = 0; index < 8; index += 1) {
    edited.push({ file: join(root, moduleFile(3, index)), text: moduleSource(3, index).replace(' * 2', ' * 3') })
  }
  await writeAll(edited)

  for (let index = 0; index < 4; index += 1) await unlink(join(root, moduleFile(4, index)))

  const added = []
  for (let index = 0; index < 4; index += 1) {
    added.push({
      file: join(root, `${packageDir(5)}/extra${pad(index, 2)}.js`),
      text: `export function ${symbolName(5, 100 + index, 0)}(seed) {\n  return seed + ${index}\n}\n`,
    })
  }
  await writeAll(added)

  // `git diff HEAD` ignores untracked paths, so stage the new files or they are invisible.
  await runGit('git', ['add', '-A'], { cwd: root })

  const changesTool = fake.tool('detect_changes')
  const changes = await bestOfThree(() => changesTool.execute({ project: before.projectId, base: 'HEAD', callerDepth: 2 }, {}))
  const changedFiles = changes.value?.files ?? []
  const changedSymbols = changes.value?.changed ?? []
  checker.check(
    `detect_changes: maps the working-tree diff (${changedFiles.length} files, ${changedSymbols.length} symbols)`,
    changes.value?.available === true && changedFiles.length === 36 && changedSymbols.length > 0,
    changes.value?.reason ?? `${changedFiles.length} files, ${changedSymbols.length} symbols`,
  )
  checker.check(
    `detect_changes: 36-file diff over ${FILE_COUNT.toLocaleString('en-US')} files in < ${CHANGES_BUDGET_MS} ms (best of 3: ${changes.ms.toFixed(1)} ms)`,
    changes.ms < CHANGES_BUDGET_MS,
    `measured ${changes.ms.toFixed(1)} ms, budget ${CHANGES_BUDGET_MS} ms`,
  )
  timings.push(`detect_changes ${changes.ms.toFixed(1)} ms`)

  // A distinct project id keeps the pre-mutation snapshot: re-indexing the same
  // id would overwrite it and compare_graphs would diff a graph against itself.
  const after = await indexProject({ root, name: 'budget-after', projectId: 'budget-after' })

  const compareTool = fake.tool('compare_graphs')
  const compare = await bestOfThree(() =>
    compareTool.execute({ before: before.projectId, after: after.projectId }, {}),
  )
  const delta = compare.value ?? {}
  const addedNodes = delta.nodes?.added?.length ?? 0
  const removedNodes = delta.nodes?.removed?.length ?? 0
  const changedNodes = delta.nodes?.changed?.length ?? 0
  checker.check(
    `compare_graphs: diffs two ${FILE_COUNT.toLocaleString('en-US')}-file graphs (+${addedNodes} / -${removedNodes} / ~${changedNodes} nodes)`,
    addedNodes > 0 && removedNodes > 0 && (delta.files?.length ?? 0) > 0,
    `+${addedNodes} / -${removedNodes} / ~${changedNodes}`,
  )
  checker.check(
    `compare_graphs: two ${FILE_COUNT.toLocaleString('en-US')}-file graphs in < ${COMPARE_BUDGET_MS} ms (best of 3: ${compare.ms.toFixed(1)} ms)`,
    compare.ms < COMPARE_BUDGET_MS,
    `measured ${compare.ms.toFixed(1)} ms, budget ${COMPARE_BUDGET_MS} ms`,
  )
  timings.push(`compare_graphs ${compare.ms.toFixed(1)} ms`)
} finally {
  await rm(base, { recursive: true, force: true })
  await rm(home, { recursive: true, force: true })
}

if (checker.failures.length > 0) {
  for (const failure of checker.failures) console.error(`FAIL ${failure.label}${failure.detail ? ` -- ${failure.detail}` : ''}`)
  console.error(`budget: ${checker.failures.length} check(s) failed`)
  process.exit(1)
}
console.log(`budget: ${checker.passed} checks passed`)
console.log(`budget: measured ${timings.join(' / ')}`)
