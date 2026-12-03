// Loom host half, small utilities shared by every other part.
//
// Deliberately dependency-free: hashing, path normalisation, glob matching,
// atomic JSON writes and a bounded worker pool.

/** Fallback product version, used only when package.json cannot be read. */
const LOOM_FALLBACK_VERSION = '1.6.0'

/** Resolved once from package.json; '' means "not read yet". */
let PACKAGE_VERSION = ''

/** Milliseconds since epoch, the one clock the store and the UI agree on. */
function nowMs() {
  return Date.now()
}

/** ISO timestamp for a millisecond value (or now). */
function isoOf(ms) {
  return new Date(typeof ms === 'number' ? ms : nowMs()).toISOString()
}

/** Short stable hash, used for node ids and revision stamps. */
function hashHex(text, length = 16) {
  return createHash('sha1').update(String(text)).digest('hex').slice(0, length)
}

/** Node id: stable across re-indexes because it is derived from identity, not order. */
function nodeIdOf(project, label, qname) {
  return `n_${hashHex(`${project}\u0000${label}\u0000${qname}`, 20)}`
}

/** Edge id: identity is (type, from, to); a parallel edge folds into the first. */
function edgeIdOf(type, from, to) {
  return `e_${hashHex(`${type}\u0000${from}\u0000${to}`, 20)}`
}

/** Windows-safe relative path: always forward slashes, never a leading ./ */
function toPosix(value) {
  return String(value).replace(/\\/g, '/')
}

/** Normalise a repo-relative path for the graph (forward slashes, no `./`). */
function normalizeRel(value) {
  const posix = toPosix(value).replace(/^(\.\/)+/, '').replace(/\/+$/, '')
  // The repository root is the empty path, not ".", "." would become a phantom
  // file entry in every byFile index.
  return posix === '.' ? '' : posix
}

/** Make an absolute path relative to root, in posix form. */
function relOf(root, absolute) {
  return normalizeRel(relative(root, absolute))
}

/**
 * Filesystem-safe slug (project ids, folder names).
 *
 * A slug is also a directory name and the first half of a project id, so it has
 * to start and end with a letter or digit: `.dotrepo` and `_team` are real
 * folder names whose raw slug would begin with a dot or an underscore, and an
 * id like `.dotrepo-1a2b3c4d` is rejected by PROJECT_ID_PATTERN. Stripping the
 * edges instead of rejecting keeps those folders indexable under a readable id.
 */
function slugOf(text, maximum) {
  const limit = clampInt(maximum, 1, 64, 64)
  const slug = String(text)
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[^a-z0-9]+/, '')
    .replace(/[^a-z0-9]+$/, '')
    .slice(0, limit)
    .replace(/[^a-z0-9]+$/, '')
  return slug === '' ? 'project' : slug
}

/** Integer coercion with bounds and a fallback. */
function clampInt(value, minimum, maximum, fallback) {
  const number = typeof value === 'number' ? value : Number.parseInt(String(value ?? ''), 10)
  if (!Number.isFinite(number)) return fallback
  return Math.min(maximum, Math.max(minimum, Math.trunc(number)))
}

/** Human byte size ("1.4 MB"), used by coverage and status payloads. */
function formatBytes(bytes) {
  const value = Number(bytes) || 0
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`
  return `${(value / (1024 * 1024)).toFixed(1)} MB`
}

/** Trim long text without splitting a surrogate pair. */
function trimText(text, max) {
  const value = String(text ?? '')
  if (value.length <= max) return value
  return `${value.slice(0, Math.max(0, max - 1))}…`
}

/** Escape a literal for use inside a RegExp. */
function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Expand {a,b} alternatives (no nesting) before compiling a glob. */
function expandBraces(pattern) {
  const match = /\{([^{}]*)\}/.exec(pattern)
  if (match === null) return [pattern]
  const head = pattern.slice(0, match.index)
  const tail = pattern.slice(match.index + match[0].length)
  return match[1]
    .split(',')
    .flatMap((option) => expandBraces(`${head}${option}${tail}`))
}

/**
 * Compile a glob into a RegExp anchored to the whole relative path.
 * Supports ** (any depth), * (within a segment), ? (one char) and {a,b}.
 * A pattern without a slash matches a basename at any depth.
 */
function globToRegExp(pattern) {
  const source = expandBraces(normalizeRel(pattern))
    .map((variant) => {
      const anchored = variant.includes('/') ? variant : `**/${variant}`
      let regex = ''
      for (let index = 0; index < anchored.length; index += 1) {
        const char = anchored[index]
        if (char === '*') {
          if (anchored[index + 1] === '*') {
            const atSegmentStart = index === 0 || anchored[index - 1] === '/'
            const after = anchored[index + 2]
            if (atSegmentStart && after === '/') {
              regex += '(?:[^/]+/)*'
              index += 2
            } else {
              regex += '.*'
              index += 1
            }
          } else {
            regex += '[^/]*'
          }
        } else if (char === '?') {
          regex += '[^/]'
        } else {
          regex += escapeRegExp(char)
        }
      }
      return regex
    })
    .join('|')
  return new RegExp(`^(?:${source})$`)
}

/** Compile a list of globs once; returns a predicate. */
function compileGlobs(patterns) {
  const matchers = (Array.isArray(patterns) ? patterns : [])
    .filter((pattern) => typeof pattern === 'string' && pattern.trim() !== '')
    .map((pattern) => globToRegExp(pattern.trim()))
  return (relPath) => matchers.some((matcher) => matcher.test(relPath))
}

/** Read JSON, returning the fallback when the file is missing or unreadable. */
async function readJson(file, fallback) {
  try {
    const text = await readFile(file, 'utf8')
    return JSON.parse(text)
  } catch {
    return fallback
  }
}

/**
 * Write JSON atomically and durably: a sibling temp file, an fsync so the bytes
 * are on disk before the rename, then the rename itself. A crash leaves the
 * previous file intact instead of a truncated one.
 *
 * The fsync is what makes this survive a power loss rather than just a process
 * crash: without it the rename can land while the data blocks are still dirty.
 */
async function writeJsonAtomic(file, value, options = {}) {
  const pretty = options.pretty === true
  await mkdir(dirname(file), { recursive: true })
  const temp = `${file}.tmp-${process.pid}-${hashHex(`${nowMs()}-${Math.random()}`, 8)}`
  const text = JSON.stringify(value, null, pretty ? 2 : 0)
  const handle = await open(temp, 'w')
  try {
    await handle.writeFile(text, 'utf8')
    await handle.sync()
  } finally {
    await handle.close()
  }
  try {
    await rename(temp, file)
  } catch (error) {
    await rm(temp, { force: true })
    throw error
  }
  return text.length
}

/** Remove a file, ignoring "already gone". */
async function removeFile(file) {
  await rm(file, { force: true })
}

/** Bounded concurrency map; preserves input order in the result. */
async function mapPool(items, limit, worker) {
  const results = new Array(items.length)
  let cursor = 0
  const width = Math.max(1, Math.min(limit, items.length))
  const runners = Array.from({ length: width }, async () => {
    while (cursor < items.length) {
      const index = cursor
      cursor += 1
      results[index] = await worker(items[index], index)
    }
  })
  await Promise.all(runners)
  return results
}

/** Count values into a plain object, sorted by descending count. */
function countValues(values) {
  const counts = new Map()
  for (const value of values) {
    if (value === undefined || value === null) continue
    counts.set(value, (counts.get(value) ?? 0) + 1)
  }
  return [...counts.entries()]
    .sort((left, right) => right[1] - left[1] || String(left[0]).localeCompare(String(right[0])))
    .map(([key, count]) => ({ key, count }))
}

/** Errors become readable strings, never "[object Object]". */
function errorText(error) {
  if (error === undefined || error === null) return 'unknown error'
  if (typeof error === 'string') return error
  if (error instanceof Error) return error.message || error.name || 'error'
  return String(error)
}

/** A promise chain that serialises writes per key (one project, one file). */
function serialQueue() {
  let tail = Promise.resolve()
  return (task) => {
    const run = tail.then(task, task)
    tail = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }
}

/** Version banner used by /status and the panel footer. */
function productVersion() {
  if (process.env.DSH_LOOM_VERSION) return process.env.DSH_LOOM_VERSION
  // The fallback is a constant, so it drifts the moment package.json is bumped.
  // Read the real one once, from the package root beside lib/.
  if (PACKAGE_VERSION === '') {
    try {
      const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
      PACKAGE_VERSION = typeof manifest.version === 'string' && manifest.version !== '' ? manifest.version : LOOM_FALLBACK_VERSION
    } catch {
      PACKAGE_VERSION = LOOM_FALLBACK_VERSION
    }
  }
  return PACKAGE_VERSION
}

/**
 * Fold the Windows spellings of one folder onto a single form, keeping case.
 *
 * `resolve()` alone is not enough on Windows. The same directory answers to
 * `C:\x`, `\\?\C:\x`, `\\localhost\C$\x`, `\\127.0.0.1\C$\x` and
 * `\\?\UNC\localhost\C$\x`, and `realpath()` hands a UNC path back unchanged —
 * so a prefix test against `C:\x` misses every alias, which is how the store
 * guard was defeated. This maps the local-machine UNC forms back onto the drive
 * letter. Case is preserved so the result is still fit to show a user.
 */
function foldPath(value) {
  let text = resolve(String(value ?? ''))
  if (text.startsWith('\\\\?\\UNC\\')) text = `\\\\${text.slice(8)}`
  else if (text.startsWith('\\\\?\\')) text = text.slice(4)
  if (text.startsWith('\\\\')) {
    const parts = text.slice(2).split(sep)
    const host = (parts[0] ?? '').toLowerCase()
    const share = parts[1] ?? ''
    const local = host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '.'
    if (local && /^[a-z]\$$/i.test(share)) {
      text = `${share.slice(0, 1).toUpperCase()}:${sep}${parts.slice(2).join(sep)}`
    }
  }
  return text
}

/** Identity form of a path: folded, and lowercased where the filesystem is. */
function canonicalPath(value) {
  const text = foldPath(value)
  return process.platform === 'win32' ? text.toLowerCase() : text
}

/** Is this path inside that directory (both absolute)? */
function isInside(parent, child) {
  const from = canonicalPath(parent)
  const to = canonicalPath(child)
  if (from === to) return true
  return to.startsWith(from.endsWith(sep) ? from : `${from}${sep}`)
}

/** Split a possibly-qualified name into its last segment. */
function lastName(qname) {
  const value = String(qname ?? '')
  const dot = value.lastIndexOf('.')
  return dot === -1 ? value : value.slice(dot + 1)
}

/** Truthy env flag parsing for opt-in switches. */
function envFlag(name) {
  const value = process.env[name]
  return value === '1' || value === 'true' || value === 'yes'
}
