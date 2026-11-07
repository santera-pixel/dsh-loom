// Loom host half — repository walking and language detection.
//
// The walker is deliberately boring: breadth-first over directories, skipping
// symlinks (loop safety), dot-directories, excluded globs and oversized files.
// It yields one entry per indexable file and never reads file contents, so the
// expensive part can be cancelled between batches.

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

  const queue = [{ abs: root, rel: '', depth: 0 }]
  while (queue.length > 0) {
    if (signal !== undefined && signal.cancelled === true) break
    const current = queue.shift()
    let entries
    try {
      entries = await readdir(current.abs, { withFileTypes: true })
    } catch (error) {
      skipped.push({ file: current.rel === '' ? '.' : current.rel, reason: `unreadable: ${errorText(error)}` })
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
        skipped.push({ file: rel, reason: 'symlink' })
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
        break
      }
      let info
      try {
        info = await stat(abs)
      } catch (error) {
        skipped.push({ file: rel, reason: `unreadable: ${errorText(error)}` })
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
  return { files, skipped, directories: [...directories].sort(), truncated, totalBytes, root }
}
