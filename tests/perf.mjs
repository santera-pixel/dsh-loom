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

if (checker.failures.length > 0) {
  console.error(`perf: ${checker.failures.length} check(s) failed`)
  process.exit(1)
}
console.log(`perf: ${checker.passed} checks passed`)
