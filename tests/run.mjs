// Runs every test suite in tests/ as its own process, so one suite's DSH_HOME,
// temp repos and module state cannot leak into the next.
import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const SKIP = new Set(['harness.mjs', 'run.mjs', 'shots.mjs'])

const suites = readdirSync(here)
  .filter((name) => name.endsWith('.mjs') && !SKIP.has(name))
  .sort()

if (suites.length === 0) {
  console.error('run: no test suites found')
  process.exit(1)
}

const failures = []
for (const suite of suites) {
  const started = Date.now()
  const result = spawnSync(process.execPath, [join(here, suite)], {
    cwd: resolve(here, '..'),
    stdio: 'inherit',
    env: { ...process.env, LOOM_TEST_SUITE: suite },
  })
  const elapsed = Date.now() - started
  if (result.status !== 0) {
    failures.push({ suite, status: result.status, elapsed })
  } else {
    console.log(`run: ${suite} ok in ${elapsed} ms`)
  }
}

console.log('')
if (failures.length > 0) {
  console.error(`run: ${failures.length} of ${suites.length} suite(s) failed`)
  for (const failure of failures) {
    console.error(`  - ${failure.suite} (exit ${failure.status}, ${failure.elapsed} ms)`)
  }
  process.exit(1)
}
console.log(`run: ${suites.length} suite(s) passed`)
