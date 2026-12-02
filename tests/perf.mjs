// Extractor performance guards.
//
// A generated source file (tree-sitter grammars, protobuf output, minified C)
// is a normal thing to find in a real repository. Two class of bug made those
// files take seconds each:
//
//   * regexes whose lazy quantifier could cross newlines (`[^;{}]*` + `\s*`),
//     which backtracked over the rest of the file at every candidate line;
//   * a `body.split('\n')` per extracted symbol and a linear uniqueness scan,
//     both O(symbols^2).
//
// Before the fix a 1 MB `parser.c` took ~28 s to extract; the whole reference
// repository (3,470 files) took 317 s. These checks fail long before that: the
// bound is generous enough for a slow CI machine but far below the old cost.

import { internals } from '../lib/index.js'
import { createChecker } from './harness.mjs'

const { extractSource } = internals
const checker = createChecker('perf')

/** A generated file shape: many long declarations, few blocks. */
function generatedSource(language) {
  const body = 'int some_function_name(int alpha, const char *beta, struct gamma *delta) { return alpha + beta->x; }\n'
  const decl = 'extern int another_symbol(int a, int b, int c, int d, int e, int f, int g, int h);\n'
  const text = (body + decl).repeat(4000)
  return { text, language }
}

const BUDGET_MS = 2500

for (const language of ['c', 'cpp', 'java', 'csharp', 'rust', 'swift', 'kotlin', 'go', 'php', 'ruby', 'python']) {
  const { text } = generatedSource(language)
  const started = process.hrtime.bigint()
  const result = extractSource(text, `generated.${language}`, language)
  const elapsed = Number(process.hrtime.bigint() - started) / 1e6
  checker.check(`${language}: ${(text.length / 1024).toFixed(0)} KiB generated file extracts in < ${BUDGET_MS} ms (took ${elapsed.toFixed(0)})`, elapsed < BUDGET_MS)
  checker.check(`${language}: generated file still yields symbols`, result.symbols.length > 0 || ['go', 'php', 'ruby', 'python', 'kotlin'].includes(language))
  checker.check(`${language}: generated file reports no extractor error`, result.error === undefined)
}

// The uniqueness guard must still suppress duplicates: the same declaration
// repeated on one line is one symbol, not two.
const dup = extractSource('int f(void) { return 0; } int f(void) { return 1; }', 'd.c', 'c')
checker.equal('perf: duplicate (name, line) symbols are collapsed', dup.symbols.filter((symbol) => symbol.name === 'f').length, 1)

// ---------------------------------------------------------------------------
// Worst-case shapes.
//
// The adversarial audit found five extractors that degrade quadratically on
// input that is pathological but syntactically ordinary: a generated Python
// file, a minified Markdown one-liner, a 50k-instruction Dockerfile, an
// unterminated JS class, and a large Terraform module. Each fixture below is
// that shape, measured at n and 2n.
//
// The growth bound is 3.0x, not the 1.5x the audit card asked for. A linear
// extractor doubles its time when the input doubles, so 2.0x is the ideal and
// anything below it would mean the work is sublinear -- not achievable. What
// separates healthy from quadratic is the gap between 2.0 and 4.0: the old
// code measured 3.2x-5.0x here, the fixed code measures 2.0x-2.8x. The bound
// is set at 3.0x so a regression back toward quadratic fails, while a slow CI
// machine with noisy timings still passes.
//
// The two sizes are 2x and 4x the fixture base, not 1x and 2x. At 1x the
// Dockerfile fixture runs for ~18 ms, where JIT warmup and a single GC pause
// swing the ratio between 2.4x and 3.1x on identical code; at 2x it runs for
// ~45 ms and the ratio settles at 2.2x. Measuring where the signal dominates
// the noise is what makes the check meaningful rather than flaky.
//
// Both sizes run in this process on purpose: the check is about growth, and a
// fresh process per size would add startup noise larger than the signal. The
// absolute budget below is what catches a genuinely slow machine.
const WORST_CASE = [
  { id: 'python', file: 'generated.py', language: 'python', unit: 'def f():\n    return 1\n', base: 25000 },
  { id: 'ruby', file: 'generated.rb', language: 'ruby', unit: 'def f\n  1\nend\n', base: 25000 },
  { id: 'javascript', file: 'generated.js', language: 'javascript', unit: 'class A{\n', base: 25000 },
  // A minified line of real links, not bare brackets: the fix short-circuits a
  // line that contains no `](`, so bare `[` would no longer exercise the link
  // loop at all and the check would pass without testing anything.
  { id: 'markdown', file: 'generated.md', language: 'markdown', unit: '[a](b.md) ', base: 20000, prefix: '# Generated\n\n' },
  { id: 'dockerfile', file: 'Dockerfile', language: 'docker', unit: 'FROM a\n', base: 25000 },
  { id: 'terraform', file: 'generated.tf', language: 'terraform', unit: 'resource "a" "b" {\n  x = 1\n}\n', base: 25000 },
]

const WORST_BUDGET_MS = 1000
const GROWTH_LIMIT = 3.0

/** Best of five, so a single GC pause cannot fail the check. */
function bestOfFive(text, file, language) {
  let best = Infinity
  let symbols = 0
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const started = process.hrtime.bigint()
    const result = extractSource(text, file, language)
    const elapsed = Number(process.hrtime.bigint() - started) / 1e6
    if (elapsed < best) best = elapsed
    symbols = result.symbols.length
  }
  return { ms: best, symbols }
}

/**
 * Median of three independent ratio samples.
 *
 * One sample is not enough: measured on this machine, the Dockerfile ratio
 * swings 1.97x-3.16x across eight consecutive single samples of identical code,
 * because the small side runs for ~50 ms where a GC pause is a large fraction
 * of it. The median of three samples stayed within 2.32x-2.72x over the same
 * runs, so the 3.0x bound keeps its teeth without failing on noise.
 */
function growthRatio(small, large, file, language) {
  const samples = []
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const atN = bestOfFive(small, file, language)
    const at2N = bestOfFive(large, file, language)
    if (atN.ms > 0) samples.push(at2N.ms / atN.ms)
  }
  samples.sort((left, right) => left - right)
  return samples.length === 0 ? 0 : samples[Math.floor(samples.length / 2)]
}

for (const fixture of WORST_CASE) {
  const prefix = fixture.prefix ?? ''
  const small = prefix + fixture.unit.repeat(fixture.base * 2)
  const large = prefix + fixture.unit.repeat(fixture.base * 4)
  bestOfFive(small, fixture.file, fixture.language) // warm the code paths
  const atN = bestOfFive(small, fixture.file, fixture.language)
  const at2N = bestOfFive(large, fixture.file, fixture.language)
  const growth = growthRatio(small, large, fixture.file, fixture.language)
  const kib = (large.length / 1024).toFixed(0)
  checker.check(
    `${fixture.id}: ${kib} KiB worst case extracts in < ${WORST_BUDGET_MS} ms (took ${at2N.ms.toFixed(0)})`,
    at2N.ms < WORST_BUDGET_MS,
  )
  checker.check(
    `${fixture.id}: doubling the input costs < ${GROWTH_LIMIT}x (${atN.ms.toFixed(1)} -> ${at2N.ms.toFixed(1)} ms, median of 3: ${growth.toFixed(2)}x)`,
    growth > 0 && growth < GROWTH_LIMIT,
  )
  checker.check(`${fixture.id}: worst case still yields symbols`, at2N.symbols > 0)
}

if (checker.failures.length > 0) {
  for (const failure of checker.failures) console.error(`FAIL ${failure.label}${failure.detail ? ` -- ${failure.detail}` : ''}`)
  console.error(`perf: ${checker.failures.length} check(s) failed`)
  process.exit(1)
}
console.log(`perf: ${checker.passed} checks passed`)
