// Worst-case extractor timings.
//
// The adversarial audit found five extractors that degrade quadratically on
// pathological but syntactically ordinary input: a generated Python file, a
// minified Markdown one-liner, a 50k-instruction Dockerfile, an unterminated
// JS class, and a big Terraform module. Each fixture below is that shape at
// three sizes, so the growth between them says whether the cost is linear.
//
// Every size runs in its own process. Measuring n, 2n and 4n in one process
// carries the previous run's heap into the next one, and the resulting ratio
// reports garbage collection, not the algorithm.
//
//   node scripts/bench-extract.mjs          # table + verdict
//   node scripts/bench-extract.mjs --json   # machine-readable

import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

/** Each fixture is a function of a repeat count, so n and 2n are the same shape. */
const FIXTURES = [
  { id: 'python', file: 'generated.py', language: 'python', unit: 'def f():\n    return 1\n', base: 25000, budgetMs: 1000 },
  { id: 'ruby', file: 'generated.rb', language: 'ruby', unit: 'def f\n  1\nend\n', base: 25000, budgetMs: 1000 },
  { id: 'javascript', file: 'generated.js', language: 'javascript', unit: 'class A{\n', base: 25000, budgetMs: 1000 },
  { id: 'markdown', file: 'generated.md', language: 'markdown', unit: '[a](b.md) ', base: 20000, budgetMs: 1000, prefix: '# Generated\n\n' },
  { id: 'dockerfile', file: 'Dockerfile', language: 'docker', unit: 'FROM a\n', base: 25000, budgetMs: 1000 },
  { id: 'terraform', file: 'generated.tf', language: 'terraform', unit: 'resource "a" "b" {\n  x = 1\n}\n', base: 25000, budgetMs: 1000 },
]

const SELF = fileURLToPath(import.meta.url)

/** One measurement, in this process. Used by the child mode only. */
async function measureHere(fixture, repeats) {
  const { internals } = await import('../lib/index.js')
  const text = (fixture.prefix ?? '') + fixture.unit.repeat(repeats)
  let best = Infinity
  let symbols = 0
  let error
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const started = process.hrtime.bigint()
    const result = internals.extractSource(text, fixture.file, fixture.language)
    const elapsed = Number(process.hrtime.bigint() - started) / 1e6
    if (elapsed < best) best = elapsed
    symbols = result.symbols.length
    error = result.error
  }
  return { ms: best, bytes: text.length, symbols, error: error ?? null }
}

const childIndex = process.argv.indexOf('--one')
if (childIndex !== -1) {
  const id = process.argv[childIndex + 1]
  const repeats = Number(process.argv[childIndex + 2])
  const fixture = FIXTURES.find((entry) => entry.id === id)
  const result = await measureHere(fixture, repeats)
  console.log(JSON.stringify(result))
  process.exit(0)
}

/** Run one size in a fresh process so the heap starts empty. */
function measureFresh(fixture, repeats) {
  const output = execFileSync(process.execPath, [SELF, '--one', fixture.id, String(repeats)], { encoding: 'utf8' })
  return JSON.parse(output.trim())
}

const rows = []
for (const fixture of FIXTURES) {
  const small = measureFresh(fixture, fixture.base)
  const large = measureFresh(fixture, fixture.base * 2)
  const huge = measureFresh(fixture, fixture.base * 4)
  const ratio = small.ms > 0 ? large.ms / small.ms : 0
  // A linear extractor quadruples with a 4x input; the 4x column is the honest
  // check because it sits far above the fixed per-file overhead.
  const quad = small.ms > 0 ? huge.ms / small.ms : 0
  rows.push({
    id: fixture.id,
    bytes: large.bytes,
    smallMs: Number(small.ms.toFixed(1)),
    largeMs: Number(large.ms.toFixed(1)),
    hugeMs: Number(huge.ms.toFixed(1)),
    ratio: Number(ratio.toFixed(2)),
    quad: Number(quad.toFixed(2)),
    symbols: large.symbols,
    error: large.error,
    budgetMs: fixture.budgetMs,
    pass: large.ms < fixture.budgetMs && quad < 6,
  })
}

if (process.argv.includes('--json')) {
  console.log(JSON.stringify(rows, null, 2))
} else {
  const pad = (value, width) => String(value).padEnd(width)
  console.log(`${pad('fixture', 12)}${pad('bytes', 10)}${pad('n ms', 9)}${pad('2n ms', 9)}${pad('4n ms', 9)}${pad('2n/n', 7)}${pad('4n/n', 7)}${pad('symbols', 9)}verdict`)
  for (const row of rows) {
    console.log(
      `${pad(row.id, 12)}${pad(row.bytes, 10)}${pad(row.smallMs, 9)}${pad(row.largeMs, 9)}${pad(row.hugeMs, 9)}${pad(row.ratio, 7)}${pad(row.quad, 7)}${pad(row.symbols, 9)}${row.pass ? 'ok' : 'SLOW'}`,
    )
  }
}

const failed = rows.filter((row) => !row.pass)
if (failed.length > 0) {
  console.error(`bench-extract: ${failed.length} fixture(s) over budget or superlinear`)
  process.exit(1)
}
