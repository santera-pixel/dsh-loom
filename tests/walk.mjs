// Walker suite: `.gitignore` support and the counters that make it visible.
//
// The bug this suite exists for: `docs/preview/react.js` -- a copy of React that
// `scripts/preview.mjs` writes into a gitignored folder -- was the largest file
// in Loom's own graph at 632 nodes, ahead of `lib/index.js` at 341. The walker
// only knew `DEFAULT_EXCLUDES` and `ALWAYS_SKIP_DIRECTORIES`, so any repository
// whose build output is not in that hardcoded list indexed its own artifacts.
//
// Every supported form is checked twice: once for the path it must skip, once
// for a near-miss it must keep. A matcher that ignores everything would pass
// the first half of this file and fail the second.

import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { internals } from '../lib/index.js'
import { createChecker } from './harness.mjs'

const { parseGitignoreText, gitignoreMatch, gitignoreIgnores, walkRepository } = internals
const checker = createChecker()

/** Build a matcher from one `.gitignore` body, as the walker does for the root. */
const matcherFor = (text, base = '') => ({ rules: parseGitignoreText(text, base) })
const ignores = (text, rel, isDir = false) => gitignoreIgnores(matcherFor(text), rel, isDir)

// ------------------------------------------------------------- the syntax ---

// Comments and blank lines carry no rule at all.
checker.equal('comments and blanks produce no rules', parseGitignoreText('# a comment\n\n   \n').length, 0)
checker.equal('a comment is not a pattern', ignores('#build/\n', 'build/x.js'), false)
checker.equal('a blank line is not a pattern', ignores('\n\n', 'anything.js'), false)

// A bare name matches at any depth, which is what makes `dist/` work everywhere.
checker.equal('bare name: matches at the root', ignores('generated.js\n', 'generated.js'), true)
checker.equal('bare name: matches at depth', ignores('generated.js\n', 'src/deep/generated.js'), true)
checker.equal('bare name: does not match a longer name', ignores('generated.js\n', 'src/generated.jsx'), false)
checker.equal('bare name: does not match a prefix', ignores('generated.js\n', 'src/ungenerated.js'), false)

// A trailing slash means "directory only".
checker.equal('trailing slash: skips the directory', ignores('build/\n', 'build', true), true)
checker.equal('trailing slash: skips what is inside it', ignores('build/\n', 'build/out.js'), true)
checker.equal('trailing slash: keeps a file of the same name', ignores('build/\n', 'build'), false)
checker.equal('trailing slash: keeps a nested file of the same name', ignores('build/\n', 'src/build'), false)

// A leading slash anchors to the folder holding the .gitignore.
checker.equal('leading slash: matches at the root', ignores('/vendor\n', 'vendor/lib.js'), true)
checker.equal('leading slash: does not match deeper', ignores('/vendor\n', 'src/vendor/lib.js'), false)
checker.equal('leading slash on a directory', ignores('/out/\n', 'out', true), true)
checker.equal('leading slash on a directory: not deeper', ignores('/out/\n', 'pkg/out', true), false)

// A slash in the middle anchors too, exactly as git does.
checker.equal('inner slash anchors: matches the path', ignores('src/gen\n', 'src/gen/a.js'), true)
checker.equal('inner slash anchors: not the same name deeper', ignores('src/gen\n', 'app/src/gen/a.js'), false)

// `**` crosses segments; `*` does not.
checker.equal('double star: leading', ignores('**/fixtures/**\n', 'a/b/fixtures/c.json'), true)
checker.equal('double star: leading matches at the root too', ignores('**/fixtures/**\n', 'fixtures/c.json'), true)
checker.equal('double star: trailing', ignores('docs/**\n', 'docs/a/b/c.md'), true)
checker.equal('double star: middle', ignores('src/**/generated.js\n', 'src/a/b/generated.js'), true)
checker.equal('single star: stays inside one segment', ignores('src/*.js\n', 'src/a/b.js'), false)
checker.equal('single star: matches one segment', ignores('src/*.js\n', 'src/a.js'), true)
checker.equal('question mark: one character', ignores('file?.js\n', 'file1.js'), true)
checker.equal('question mark: not two', ignores('file?.js\n', 'file12.js'), false)

// Negation re-includes, and the last matching rule wins.
checker.equal('negation: re-includes a file', ignores('*.log\n!keep.log\n', 'keep.log'), false)
checker.equal('negation: leaves the rest ignored', ignores('*.log\n!keep.log\n', 'other.log'), true)
checker.equal('negation: order matters', ignores('!keep.log\n*.log\n', 'keep.log'), true)
checker.equal(
  'negation: cannot resurrect a file inside an ignored folder',
  ignores('build/\n!build/keep.js\n', 'build/keep.js'),
  true,
)

// A nested file's rules are scoped to its own folder.
const nested = matcherFor('*.snap\n', 'src/__snapshots__')
checker.equal('nested: matches inside its folder', gitignoreIgnores(nested, 'src/__snapshots__/a.snap'), true)
checker.equal('nested: does not leak upward', gitignoreIgnores(nested, 'a.snap'), false)
checker.equal('nested: does not leak sideways', gitignoreIgnores(nested, 'lib/a.snap'), false)

// The rule is reported, not just the boolean: the skip reason names the pattern.
checker.equal('the matching rule is named', gitignoreMatch(matcherFor('build/\n'), 'build/x.js').pattern, 'build/')
checker.equal('a negated rule reports nothing', gitignoreMatch(matcherFor('*.log\n!keep.log\n'), 'keep.log'), undefined)

// ------------------------------------------------------------ the walker ---

const base = await mkdtemp(join(tmpdir(), 'loom-walk-'))

/** A repository whose .gitignore exercises every supported form at once. */
async function makeRepo(name, gitignore) {
  const root = join(base, name)
  await mkdir(join(root, 'src'), { recursive: true })
  await mkdir(join(root, 'docs', 'preview'), { recursive: true })
  await mkdir(join(root, 'generated'), { recursive: true })
  await mkdir(join(root, 'src', 'assets'), { recursive: true })
  await mkdir(join(root, 'assets'), { recursive: true })
  await mkdir(join(root, 'src', 'nested'), { recursive: true })
  await writeFile(join(root, 'src', 'main.js'), 'export function main() {\n  return 1\n}\n')
  await writeFile(join(root, 'src', 'main.test.js'), 'export const t = 1\n')
  await writeFile(join(root, 'docs', 'preview', 'react.js'), 'module.exports = {}\n')
  await writeFile(join(root, 'docs', 'guide.md'), '# Guide\n')
  await writeFile(join(root, 'generated', 'bundle.js'), 'module.exports = 2\n')
  await writeFile(join(root, 'assets', 'lib.js'), 'module.exports = 3\n')
  await writeFile(join(root, 'src', 'assets', 'lib.js'), 'module.exports = 4\n')
  await writeFile(join(root, 'src', 'nested', 'keep.snap'), 'snapshot\n')
  await writeFile(join(root, 'src', 'nested', 'drop.snap'), 'snapshot\n')
  await writeFile(join(root, 'debug.log'), 'log\n')
  await writeFile(join(root, 'keep.log'), 'log\n')
  await writeFile(join(root, '.gitignore'), gitignore)
  return root
}

// `build/` and `vendor/` are deliberately not used here: both are already in
// ALWAYS_SKIP_DIRECTORIES, so a rule naming them would prove nothing about the
// matcher. These names are only ignored because the .gitignore says so.
const GITIGNORE = [
  '# build output',
  'generated/',
  'docs/preview/',
  '/assets',
  '*.log',
  '!keep.log',
  '',
].join('\n')

try {
  const root = await makeRepo('repo', GITIGNORE)
  const walked = await walkRepository({ root, settings: { includeHidden: false } })
  const rels = walked.files.map((entry) => entry.rel).sort()
  const has = (rel) => rels.includes(rel)

  checker.check('walker: a plain source file is indexed', has('src/main.js'), rels.join(','))
  checker.check('walker: a directory rule skips the folder', !has('generated/bundle.js'), rels.join(','))
  checker.check('walker: a nested directory rule skips the folder', !has('docs/preview/react.js'), rels.join(','))
  checker.check('walker: the folder next to it is kept', has('docs/guide.md'), rels.join(','))
  checker.check('walker: an anchored rule skips the root folder', !has('assets/lib.js'), rels.join(','))
  checker.check('walker: the anchored rule does not reach deeper', has('src/assets/lib.js'), rels.join(','))
  checker.check('walker: a glob skips matching files', !has('debug.log'), rels.join(','))
  checker.check('walker: a negation keeps its file', has('keep.log'), rels.join(','))
  checker.check('walker: an unignored file survives', has('src/main.test.js'), rels.join(','))

  // The counters are the point: a silent skip is the bug being fixed.
  checker.equal('walker: the ignored count is reported', walked.gitignore.skipped, 4)
  checker.equal('walker: the .gitignore file itself is counted', walked.gitignore.files, 1)
  checker.equal('walker: the rule count is reported', walked.gitignore.rules, 5)
  checker.check('walker: the patterns are named', walked.gitignore.patterns.includes('generated/'), JSON.stringify(walked.gitignore.patterns))
  const reasons = walked.skipped.filter((entry) => entry.reason.startsWith('gitignored:')).map((entry) => entry.file).sort()
  checker.equal('walker: each skip is recorded with its path', reasons.join(','), 'assets,debug.log,docs/preview,generated')
  checker.check(
    'walker: the skip reason names the pattern',
    walked.skipped.some((entry) => entry.file === 'debug.log' && entry.reason === 'gitignored: *.log'),
    JSON.stringify(walked.skipped),
  )

  // The setting is a real switch, not decoration.
  const off = await walkRepository({ root, settings: { includeHidden: false, respectGitignore: false } })
  const offRels = off.files.map((entry) => entry.rel)
  checker.check('walker: respectGitignore=false indexes the ignored folder', offRels.includes('docs/preview/react.js'), offRels.join(','))
  checker.check('walker: respectGitignore=false indexes the ignored file', offRels.includes('debug.log'), offRels.join(','))
  checker.equal('walker: respectGitignore=false reports no gitignore skips', off.gitignore.skipped, 0)

  // A repository without a .gitignore must behave exactly as before.
  const bare = await mkdtemp(join(base, 'bare-'))
  await writeFile(join(bare, 'a.js'), 'export const a = 1\n')
  const bareWalk = await walkRepository({ root: bare, settings: { includeHidden: false } })
  checker.equal('walker: no .gitignore means no rules', bareWalk.gitignore.rules, 0)
  checker.equal('walker: no .gitignore means nothing skipped', bareWalk.gitignore.skipped, 0)
  checker.check('walker: no .gitignore still indexes files', bareWalk.files.some((entry) => entry.rel === 'a.js'))

  // A nested .gitignore applies to its own subtree only.
  const nestedRoot = await makeRepo('nested-repo', '')
  await writeFile(join(nestedRoot, 'src', 'nested', '.gitignore'), '*.snap\n!keep.snap\n')
  const nestedWalk = await walkRepository({ root: nestedRoot, settings: { includeHidden: false } })
  const nestedRels = nestedWalk.files.map((entry) => entry.rel)
  checker.check('walker: a nested .gitignore skips inside its folder', !nestedRels.includes('src/nested/drop.snap'), nestedRels.join(','))
  checker.check('walker: a nested .gitignore keeps the other file', nestedRels.includes('src/nested/keep.snap'), nestedRels.join(','))
  checker.equal('walker: nested files are counted', nestedWalk.gitignore.files, 1)

  // A malformed .gitignore must not take the walk down. (`***` is not used as
  // the hostile case: it is a valid git pattern that matches every name.)
  const hostileRoot = await makeRepo('hostile-repo', '[\n!\n\\\na[b\n')
  const hostileWalk = await walkRepository({ root: hostileRoot, settings: { includeHidden: false } })
  checker.check('walker: a malformed .gitignore still indexes the source', hostileWalk.files.some((entry) => entry.rel === 'src/main.js'))
  checker.equal('walker: a malformed .gitignore does not ignore everything', hostileWalk.gitignore.skipped, 0)
} finally {
  await rm(base, { recursive: true, force: true })
}

console.log(`walk: ${checker.passed} checks passed`)
if (checker.failures.length > 0) {
  for (const failure of checker.failures) console.error(`  FAIL ${failure.label}${failure.detail ? `, ${failure.detail}` : ''}`)
  process.exit(1)
}
