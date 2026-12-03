// Loom host half, `.gitignore` support for the walker.
//
// The walker's job is to index what a person wrote, not what a build produced.
// `DEFAULT_EXCLUDES` and `ALWAYS_SKIP_DIRECTORIES` cover the usual suspects, but
// every repository keeps its own list in `.gitignore`, and a generated bundle
// that is not in that hardcoded list becomes the biggest file in the graph:
// `docs/preview/react.js`, a copy of React that `scripts/preview.mjs` writes,
// held 632 nodes -- ahead of `lib/index.js` at 341.
//
// This part answers one question -- would git ignore this path? -- and the
// supported subset is documented in docs/CONTRACTS.md §11. It is a subset on
// purpose: full gitignore semantics add escape sequences, `[!...]` corner cases
// and per-rule whitespace rules that no repository in practice needs, and every
// one of them is a second glob engine to keep correct.

/** A `.gitignore` bigger than this is a data file, not a rule list. */
const GITIGNORE_MAX_BYTES = 256 * 1024

/** How many `.gitignore` files one walk will read (nested files included). */
const GITIGNORE_MAX_FILES = 200

/** How many ignored paths are named in the run report before it just counts. */
const GITIGNORE_SKIP_RECORDS = 200

/** The matcher a walk starts with: no rules, nothing ignored. */
const EMPTY_GITIGNORE = Object.freeze({ rules: Object.freeze([]) })

/**
 * Translate the glob part of one gitignore pattern into a RegExp source.
 *
 * `*` stays inside a segment, `?` is one character, `**` crosses segments, and
 * `[...]` is a character class (with `!` as the negation marker, as git uses).
 */
function gitignoreGlobSource(pattern) {
  let source = ''
  for (let index = 0; index < pattern.length; index += 1) {
    const char = pattern[index]
    if (char === '*') {
      if (pattern[index + 1] === '*') {
        const atSegmentStart = index === 0 || pattern[index - 1] === '/'
        if (atSegmentStart && pattern[index + 2] === '/') {
          // `**/` -- any number of leading segments, including none.
          source += '(?:[^/]+/)*'
          index += 2
        } else {
          // `**` at the end or inside a segment: cross segments.
          source += '.*'
          index += 1
        }
      } else {
        source += '[^/]*'
      }
      continue
    }
    if (char === '?') {
      source += '[^/]'
      continue
    }
    if (char === '[') {
      const close = pattern.indexOf(']', index + 1)
      if (close === -1) {
        source += '\\['
        continue
      }
      const body = pattern.slice(index + 1, close)
      const negated = body.startsWith('!') ? `^${body.slice(1)}` : body
      source += `[${negated.replace(/\\/g, '\\\\')}]`
      index = close
      continue
    }
    source += escapeRegExp(char)
  }
  return source
}

/**
 * Parse one `.gitignore` line into a rule, or undefined when it carries none.
 *
 * `baseRel` is the folder the file lives in, repo-relative and posix; rules from
 * a nested file are scoped to it, which is what makes one flat rule list enough
 * for the whole walk.
 */
function gitignoreRule(line, baseRel) {
  let text = String(line).replace(/\r$/, '')
  if (text === '' || text.startsWith('#')) return undefined
  // Trailing whitespace is insignificant in git unless escaped; Loom does not
  // support the escape, so it trims and says so in the contract.
  text = text.replace(/\s+$/, '')
  if (text === '') return undefined
  let negate = false
  if (text.startsWith('!')) {
    negate = true
    text = text.slice(1)
  }
  let dirOnly = false
  if (text.endsWith('/')) {
    dirOnly = true
    text = text.slice(0, -1)
  }
  let anchored = false
  if (text.startsWith('/')) {
    anchored = true
    text = text.slice(1)
  }
  if (text === '') return undefined
  // A slash anywhere but the end anchors the pattern to the file's folder.
  if (text.includes('/')) anchored = true
  const source = gitignoreGlobSource(text)
  return {
    pattern: `${negate ? '!' : ''}${dirOnly ? `${text}/` : text}`,
    base: baseRel,
    negate,
    dirOnly,
    regex: new RegExp(anchored ? `^${source}$` : `^(?:[^/]+/)*${source}$`),
  }
}

/** Parse a whole `.gitignore` body into rules scoped to `baseRel`. */
function parseGitignoreText(text, baseRel = '') {
  const rules = []
  for (const line of String(text ?? '').split('\n')) {
    const rule = gitignoreRule(line, baseRel)
    if (rule !== undefined) rules.push(rule)
  }
  return rules
}

/**
 * Read one `.gitignore` and return its rules.
 *
 * A missing, unreadable or oversized file is not an error: the walk simply has
 * no rules from that folder, which is the same outcome as an empty file.
 */
async function readGitignoreRules(abs, baseRel) {
  const info = await stat(abs).catch(() => undefined)
  if (info === undefined || info.isFile() !== true || info.size > GITIGNORE_MAX_BYTES) return []
  const text = await readFile(abs, 'utf8').catch(() => '')
  if (text === '') return []
  return parseGitignoreText(text, baseRel)
}

/** A matcher with more rules appended; the input is never mutated. */
function appendGitignoreRules(matcher, rules) {
  if (rules.length === 0) return matcher
  const existing = matcher === undefined || matcher === null ? [] : matcher.rules
  return { rules: [...existing, ...rules] }
}

/** Does one rule match this repo-relative path? */
function gitignoreRuleMatches(rule, rel, isDir) {
  if (rule.dirOnly && isDir !== true) return false
  if (rule.base !== '') {
    if (!rel.startsWith(`${rule.base}/`)) return false
    return rule.regex.test(rel.slice(rule.base.length + 1))
  }
  return rule.regex.test(rel)
}

/**
 * The rule that makes git ignore this path, or undefined when it is kept.
 *
 * Last matching rule wins, and an ignored ancestor folder wins over any
 * negation below it -- git never descends into it either, so a `!` inside an
 * ignored folder cannot resurrect a file.
 */
function gitignoreMatch(matcher, rel, isDir) {
  const rules = matcher === undefined || matcher === null ? [] : matcher.rules
  if (!Array.isArray(rules) || rules.length === 0) return undefined
  const parts = String(rel).split('/')
  for (let index = 1; index < parts.length; index += 1) {
    const ancestor = parts.slice(0, index).join('/')
    let ignored
    for (const rule of rules) if (gitignoreRuleMatches(rule, ancestor, true)) ignored = rule.negate ? undefined : rule
    if (ignored !== undefined) return ignored
  }
  let ignored
  for (const rule of rules) if (gitignoreRuleMatches(rule, rel, isDir)) ignored = rule.negate ? undefined : rule
  return ignored
}

/** Boolean form of `gitignoreMatch`, for callers that only need the answer. */
function gitignoreIgnores(matcher, rel, isDir) {
  return gitignoreMatch(matcher, rel, isDir) !== undefined
}
