// Loom host half, repository walking and language detection.
//
// The walker is deliberately boring: breadth-first over directories, skipping
// symlinks (loop safety), dot-directories, excluded globs and oversized files.
// It yields one entry per indexable file and never reads file contents, so the
// expensive part can be cancelled between batches.

/** How many symlink targets are resolved before the walker stops asking. */
const LINK_READ_LIMIT = 200

/** Is `target` the root itself or somewhere under it? */
function isInsideRoot(root, target) {
  const base = root.endsWith(sep) ? root : root + sep
  return target === root || target.startsWith(base)
}

/** Extension → language id. Everything not listed is still indexed as a File. */
const LANGUAGE_BY_EXTENSION = Object.freeze({
  '.js': 'javascript', '.mjs': 'javascript', '.cjs': 'javascript', '.jsx': 'javascript',
  '.ts': 'typescript', '.tsx': 'typescript', '.mts': 'typescript', '.cts': 'typescript',
  '.py': 'python', '.pyi': 'python',
  '.go': 'go',
  '.rs': 'rust',
  '.java': 'java', '.kt': 'kotlin', '.kts': 'kotlin', '.scala': 'scala', '.groovy': 'groovy',
  '.cs': 'csharp', '.fs': 'fsharp',
  '.c': 'c', '.h': 'c', '.cc': 'cpp', '.cpp': 'cpp', '.cxx': 'cpp', '.hpp': 'cpp', '.hh': 'cpp', '.hxx': 'cpp',
  '.php': 'php',
  '.rb': 'ruby',
  '.swift': 'swift',
  '.m': 'objectivec', '.mm': 'objectivec',
  '.lua': 'lua', '.pl': 'perl', '.pm': 'perl', '.r': 'r', '.jl': 'julia',
  '.ex': 'elixir', '.exs': 'elixir', '.erl': 'erlang', '.hs': 'haskell', '.ml': 'ocaml',
  '.dart': 'dart', '.zig': 'zig', '.nim': 'nim', '.clj': 'clojure', '.vue': 'vue', '.svelte': 'svelte',
  '.sh': 'shell', '.bash': 'shell', '.zsh': 'shell', '.ps1': 'powershell', '.psm1': 'powershell', '.bat': 'batch', '.cmd': 'batch',
  '.sql': 'sql',
  '.json': 'json', '.jsonc': 'json', '.yaml': 'yaml', '.yml': 'yaml', '.toml': 'toml', '.ini': 'ini',
  '.md': 'markdown', '.mdx': 'markdown', '.rst': 'rst', '.txt': 'text',
  '.html': 'html', '.htm': 'html', '.css': 'css', '.scss': 'scss', '.sass': 'sass', '.less': 'less',
  '.proto': 'protobuf', '.graphql': 'graphql', '.gql': 'graphql',
  '.tf': 'terraform', '.tfvars': 'terraform', '.hcl': 'hcl',
  '.dockerfile': 'docker', '.mk': 'make', '.cmake': 'cmake',
})

/** Language ids that get a real symbol extractor today. */
const LANGUAGE_LABELS = Object.freeze({
  javascript: 'JavaScript',
  typescript: 'TypeScript',
  python: 'Python',
  go: 'Go',
  rust: 'Rust',
  java: 'Java',
  kotlin: 'Kotlin',
  csharp: 'C#',
  c: 'C',
  cpp: 'C++',
  php: 'PHP',
  ruby: 'Ruby',
  swift: 'Swift',
  json: 'JSON',
  yaml: 'YAML',
  toml: 'TOML',
  markdown: 'Markdown',
  sql: 'SQL',
  shell: 'Shell',
  html: 'HTML',
  css: 'CSS',
  terraform: 'Terraform',
  docker: 'Docker',
})

/** Filenames that map to a language without a useful extension. */
const LANGUAGE_BY_FILENAME = Object.freeze({
  dockerfile: 'docker',
  'docker-compose.yml': 'docker',
  'docker-compose.yaml': 'docker',
  makefile: 'make',
  gemfile: 'ruby',
  rakefile: 'ruby',
  'cmakelists.txt': 'cmake',
  'go.mod': 'go',
  'cargo.toml': 'rust',
  'package.json': 'json',
  'tsconfig.json': 'json',
})

/** Detect the language of a repo-relative path. */
function languageOf(file) {
  const name = normalizeRel(file)
  const lowerBase = name.slice(name.lastIndexOf('/') + 1).toLowerCase()
  if (LANGUAGE_BY_FILENAME[lowerBase] !== undefined) return LANGUAGE_BY_FILENAME[lowerBase]
  if (lowerBase.startsWith('dockerfile')) return 'docker'
  if (lowerBase.endsWith('.d.ts')) return 'typescript'
  const extension = extname(lowerBase)
  return LANGUAGE_BY_EXTENSION[extension] ?? 'unknown'
}

/** A human label for a language id ("TypeScript", "unknown"). */
function languageLabel(language) {
  return LANGUAGE_LABELS[language] ?? language
}

/** Directories that are never worth descending into. */
const ALWAYS_SKIP_DIRECTORIES = new Set([
  'node_modules', '.git', '.hg', '.svn', 'dist', 'build', 'out', 'coverage',
  '.next', '.nuxt', '.svelte-kit', '.venv', 'venv', '__pycache__', '.cache',
  '.idea', '.vscode', '.dsh', '.loom', 'target', 'vendor',
])

/** Filenames that are binary or generated and never indexed. */
const ALWAYS_SKIP_FILES = new Set([
  'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'composer.lock', 'Cargo.lock', 'poetry.lock',
])

/**
 * Hidden directories that carry the repository's contract rather than noise.
 * `.github` is filtered further: only the workflow and action folders inside it
 * are infrastructure, the issue templates are not.
 */
const HIDDEN_DIRECTORIES = new Set(['.github', '.gitlab', '.circleci', '.devcontainer'])

/** Dotfiles that describe CI or the build environment. */
const HIDDEN_FILE_PATTERN = /^\.(gitlab-ci|travis|drone|pre-commit-config)\.ya?ml$|^\.env\.(example|sample|template)$/i

/**
 * Should this directory be walked?
 *
 * Hidden directories are noise by default, with the exception of the CI config
 * folders, and inside `.github` only `workflows`/`actions` are infrastructure --
 * issue templates and funding files are not part of the codebase's contract.
 */
function allowDirectory(parentRel, name) {
  const parentBase = parentRel.slice(parentRel.lastIndexOf('/') + 1)
  if (parentBase === '.github') return name === 'workflows' || name === 'actions'
  if (!name.startsWith('.')) return true
  return HIDDEN_DIRECTORIES.has(name)
}

/** Is this entry a test file (used when a project excludes tests)? */
function looksLikeTest(relPath) {
  const lower = relPath.toLowerCase()
  return (
    /(^|\/)(tests?|__tests__|specs?)\//.test(lower) ||
    /\.(test|spec|e2e)\.[a-z0-9]+$/.test(lower) ||
    /(^|\/)test_[^/]+\.py$/.test(lower)
  )
}

/**
 * Walk a repository.
 * Returns { files, skipped, truncated, totalBytes, directories } where files are
 * { rel, abs, size, language } in stable path order.
 */
async function walkRepository(options) {
  const root = resolve(options.root)
  const settings = options.settings ?? DEFAULT_SETTINGS
  const isExcluded = compileGlobs(settings.excludes)
  const signal = options.signal
  const maxFiles = clampInt(settings.maxFiles, 1, 500000, DEFAULT_SETTINGS.maxFiles)
  const maxBytes = clampInt(settings.maxFileSizeKb, 8, 51200, DEFAULT_SETTINGS.maxFileSizeKb) * 1024
  const files = []
  const skipped = []
  const directories = new Set()
  let totalBytes = 0
  let truncated = false
  let truncatedAt = ''
  let linkReads = 0

  const queue = [{ abs: root, rel: '', depth: 0 }]
  while (queue.length > 0) {
    if (signal !== undefined && signal.cancelled === true) break
    const current = queue.shift()
    let entries
    try {
      entries = await readdir(current.abs, { withFileTypes: true })
    } catch (error) {
      const code = error !== null && typeof error === 'object' ? error.code : ''
      skipped.push({
        file: current.rel === '' ? '.' : current.rel,
        reason: code === 'ENOENT' ? 'vanished during the walk' : `unreadable: ${errorText(error)}`,
      })
      continue
    }
    const names = entries
      .map((entry) => ({ entry, name: entry.name }))
      .sort((left, right) => left.name.localeCompare(right.name))
    for (const { entry, name } of names) {
      if (signal !== undefined && signal.cancelled === true) break
      const rel = current.rel === '' ? name : `${current.rel}/${name}`
      const abs = join(current.abs, name)
      if (entry.isSymbolicLink()) {
        // A junction or symlink is never followed, so a loop cannot hang the
        // walk. Naming the target is what turns "skipped" into a diagnosis:
        // "points back into ." is a loop, "-> ../shared" is a deliberate link.
        let target = ''
        if (linkReads < LINK_READ_LIMIT) {
          linkReads += 1
          target = await realpath(abs).catch(() => '')
        }
        if (target === '') {
          skipped.push({ file: rel, reason: 'symlink: target could not be resolved' })
          continue
        }
        const inside = isInsideRoot(root, target)
        const shown = inside ? relative(root, target) || '.' : target
        skipped.push({
          file: rel,
          reason: inside ? `symlink loop: points back into ${shown}` : `symlink: -> ${shown}`,
        })
        continue
      }
      if (entry.isDirectory()) {
        if (settings.includeHidden !== true && !allowDirectory(current.rel, name)) continue
        if (ALWAYS_SKIP_DIRECTORIES.has(name)) continue
        if (isExcluded(`${rel}/`)) continue
        if (current.depth >= 32) {
          skipped.push({ file: rel, reason: 'directory depth limit' })
          continue
        }
        directories.add(rel)
        queue.push({ abs, rel, depth: current.depth + 1 })
        continue
      }
      if (!entry.isFile()) continue
      if (ALWAYS_SKIP_FILES.has(name)) continue
      if (name.startsWith('.') && settings.includeHidden !== true && !HIDDEN_FILE_PATTERN.test(name)) continue
      if (isExcluded(rel)) continue
      if (settings.indexTests === false && looksLikeTest(rel)) continue
      if (files.length >= maxFiles) {
        truncated = true
        truncatedAt = rel
        break
      }
      let info
      try {
        info = await stat(abs)
      } catch (error) {
        const code = error !== null && typeof error === 'object' ? error.code : ''
        skipped.push({
          file: rel,
          reason: code === 'ENOENT' ? 'vanished during the walk' : `unreadable: ${errorText(error)}`,
        })
        continue
      }
      if (info.size > maxBytes) {
        skipped.push({ file: rel, reason: `too large (${formatBytes(info.size)})` })
        continue
      }
      totalBytes += info.size
      files.push({ rel: normalizeRel(rel), abs, size: info.size, language: languageOf(rel) })
      if (typeof options.onFile === 'function') options.onFile(files.length)
    }
    if (truncated) break
  }

  files.sort((left, right) => left.rel.localeCompare(right.rel))
  return { files, skipped, directories: [...directories].sort(), truncated, truncatedAt, totalBytes, root }
}

/**
 * Preview a folder before indexing it.
 *
 * The form needs to answer three questions before the user commits: is this a
 * folder at all, what would Loom index from it, and what would it silently
 * leave out. Walking everything to answer that would make the preview as slow
 * as the index, so the walk stops after a time and file budget and says so.
 */
const INSPECT_BUDGET_MS = 1200
const INSPECT_MAX_FILES = 30000

async function inspectRoot(root, settings) {
  const requested = String(root ?? '').trim()
  const report = {
    root: requested,
    exists: false,
    isDirectory: false,
    storeGuard: false,
    indexable: false,
    reason: '',
    code: 'ok',
    fileCount: 0,
    directories: 0,
    totalBytes: 0,
    languages: [],
    sample: [],
    skipped: 0,
    truncateReason: '',
    warnings: [],
  }
  if (requested === '') {
    report.reason = 'type the folder you want to index'
    report.code = 'empty_root'
    return report
  }
  if (isAbsolute(requested) === false) {
    report.reason = `use a full path, for example C:\\work\\my-repo (got "${requested}")`
    report.code = 'relative_root'
    return report
  }
  const absolute = resolve(requested)
  report.root = absolute
  const info = await stat(absolute).catch(() => undefined)
  if (info === undefined) {
    report.reason = `that path does not exist: ${absolute}`
    report.code = 'missing_root'
    return report
  }
  report.exists = true
  if (!info.isDirectory()) {
    report.reason = `that path is a file, not a folder: ${absolute}`
    report.code = 'not_a_directory'
    return report
  }
  report.isDirectory = true

  const signal = { cancelled: false }
  const budgeted = { ...effectiveSettings({ ...DEFAULT_SETTINGS, ...(settings ?? {}) }), maxFiles: INSPECT_MAX_FILES }
  const timer = setTimeout(() => {
    signal.cancelled = true
  }, INSPECT_BUDGET_MS)
  let walked
  try {
    walked = await walkRepository({ root: absolute, settings: budgeted, signal })
  } finally {
    clearTimeout(timer)
  }

  const languageTotals = new Map()
  for (const file of walked.files) {
    const current = languageTotals.get(file.language) ?? { language: file.language, label: languageLabel(file.language), files: 0, bytes: 0 }
    current.files += 1
    current.bytes += file.size
    languageTotals.set(file.language, current)
  }
  report.fileCount = walked.files.length
  report.directories = walked.directories.length
  report.totalBytes = walked.totalBytes
  report.languages = [...languageTotals.values()].sort((left, right) => right.files - left.files || left.label.localeCompare(right.label))
  report.sample = walked.files.slice(0, 8).map((file) => file.rel)
  report.skipped = walked.skipped.length

  if (signal.cancelled === true) {
    report.truncateReason = 'scan paused after 1.2 s'
    report.warnings.push(`large folder: counted the first ${report.fileCount} files and stopped early, so the real count is higher`)
  } else if (walked.truncated === true) {
    report.truncateReason = 'file cap'
    report.warnings.push(`more than ${INSPECT_MAX_FILES} files; indexing will stop at your maxFiles setting`)
  }
  if (report.fileCount === 0) {
    report.warnings.push('no indexable files here: this looks like a build output, a data folder, or the wrong directory')
    report.code = 'no_files'
  }
  const unreadable = walked.skipped.filter((entry) => entry.reason.startsWith('unreadable')).length
  const symlinkEntries = walked.skipped.filter((entry) => entry.reason.startsWith('symlink'))
  const symlinks = symlinkEntries.length
  const symlinkLoops = symlinkEntries.filter((entry) => entry.reason.startsWith('symlink loop')).length
  const tooLarge = walked.skipped.filter((entry) => entry.reason.startsWith('too large')).length
  if (unreadable > 0) report.warnings.push(`${unreadable} folders or files could not be read and will be skipped`)
  if (symlinks > 0) {
    report.warnings.push(
      symlinks === 1
        ? '1 symlink will be skipped: Loom never follows them, so linked code is not indexed'
        : `${symlinks} symlinks will be skipped: Loom never follows them, so linked code is not indexed`,
    )
  }
  if (symlinkLoops > 0) {
    report.warnings.push(
      symlinkLoops === 1
        ? '1 of them points back into the folder itself, so it would loop'
        : `${symlinkLoops} of them point back into the folder itself, so they would loop`,
    )
  }
  if (tooLarge > 0) {
    report.warnings.push(
      tooLarge === 1 ? '1 file exceeds the size cap and will be skipped' : `${tooLarge} files exceed the size cap and will be skipped`,
    )
  }

  report.indexable = report.fileCount > 0
  report.files = walked.files.length
  return report
}
