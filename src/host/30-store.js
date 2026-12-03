// Loom host half, persistence.
//
// Layout under the DSH home (DSH_HOME wins, else ~/.dsh):
//
//   dsh-loom/
//     registry.json          project cards: root, stats, status, timestamps
//     settings.json          defaults for indexing (excludes, caps)
//     projects/<id>/graph.json
//     projects/<id>/*.corrupt-<ts>   quarantined payloads (never silently dropped)
//
// Every write is atomic (temp file + rename) and serialised per key, so a crash
// or a concurrent tool call cannot interleave two writers into one JSON file.

/** Directory under the DSH home. */
const LOOM_DIR_NAME = 'dsh-loom'

/** Registry format revision. */
const REGISTRY_VERSION = 1

/** Default excludes: directories and files that never carry useful symbols. */
const DEFAULT_EXCLUDES = Object.freeze([
  '**/node_modules/**',
  '**/.git/**',
  '**/.hg/**',
  '**/.svn/**',
  '**/dist/**',
  '**/build/**',
  '**/out/**',
  '**/.next/**',
  '**/.nuxt/**',
  '**/.svelte-kit/**',
  '**/coverage/**',
  '**/vendor/**',
  '**/.venv/**',
  '**/venv/**',
  '**/__pycache__/**',
  '**/target/**',
  '**/.idea/**',
  '**/.vscode/**',
  '**/.cache/**',
  '**/*.min.js',
  '**/*.min.css',
  '**/*.map',
  '**/*.lock',
  '**/package-lock.json',
  '**/pnpm-lock.yaml',
  '**/yarn.lock',
])

/** Indexing defaults; a project may override any of these. */
const DEFAULT_SETTINGS = Object.freeze({
  excludes: [...DEFAULT_EXCLUDES],
  maxFiles: 20000,
  maxNodes: 400000,
  maxFileSizeKb: 1024,
  includeHidden: false,
  indexTests: true,
  respectGitignore: true,
  autoIndex: false,
})

/** Absolute DSH home. */
function loomHome() {
  const override = process.env.DSH_HOME
  const base = override !== undefined && override.trim() !== '' ? resolve(override) : join(homedir(), '.dsh')
  return join(base, LOOM_DIR_NAME)
}

/**
 * Stable project id from its root path: readable slug + path hash.
 *
 * The whole id must fit PROJECT_ID_PATTERN (64 characters), so the readable
 * part is capped at 55 to leave room for the 8-character hash and the dash.
 */
function projectIdFor(root) {
  const absolute = resolve(root)
  return `${slugOf(basename(absolute), 55)}-${hashHex(toPosix(absolute).toLowerCase(), 8)}`
}

/**
 * A project id is a directory name directly under `<home>/projects`, so it is
 * validated like one: no separators, no `..`, no reserved object keys. Anything
 * rejected here can never reach `projectDir()`, and therefore can never write
 * or delete outside the store.
 */
const PROJECT_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/
const RESERVED_PROJECT_IDS = new Set(['__proto__', 'constructor', 'prototype'])

/** Is this a project id Loom may use as a directory name? */
function isValidProjectId(value) {
  if (typeof value !== 'string') return false
  if (value === '' || value.includes('..')) return false
  if (RESERVED_PROJECT_IDS.has(value)) return false
  return PROJECT_ID_PATTERN.test(value)
}

/** Keys `normalizeProjectEntry` owns; anything else is carried through as-is. */
const KNOWN_PROJECT_KEYS = new Set(['id', 'name', 'root', 'createdAt', 'updatedAt', 'status', 'lastIndexedAt', 'durationMs', 'files', 'nodes', 'edges', 'languages', 'error', 'settings', 'skipped', 'extractorErrors', 'warnings', 'truncated'])

/** Normalise a persisted project entry (defensive: old/partial files load). */
function normalizeProjectEntry(entry) {
  const id = typeof entry?.id === 'string' ? entry.id : ''
  if (!isValidProjectId(id)) return undefined
  const normalized = {
    id,
    name: typeof entry.name === 'string' && entry.name !== '' ? entry.name : id,
    root: typeof entry.root === 'string' ? entry.root : '',
    createdAt: typeof entry.createdAt === 'number' ? entry.createdAt : nowMs(),
    updatedAt: typeof entry.updatedAt === 'number' ? entry.updatedAt : nowMs(),
    status: entry.status === 'indexing' || entry.status === 'error' ? entry.status : 'idle',
    lastIndexedAt: typeof entry.lastIndexedAt === 'number' ? entry.lastIndexedAt : 0,
    durationMs: typeof entry.durationMs === 'number' ? entry.durationMs : 0,
    files: typeof entry.files === 'number' ? entry.files : 0,
    nodes: typeof entry.nodes === 'number' ? entry.nodes : 0,
    edges: typeof entry.edges === 'number' ? entry.edges : 0,
    languages: entry.languages && typeof entry.languages === 'object' ? entry.languages : {},
    error: typeof entry.error === 'string' ? entry.error : '',
    settings: entry.settings && typeof entry.settings === 'object' ? entry.settings : {},
    skipped: Array.isArray(entry.skipped) ? entry.skipped.filter((item) => item !== null && typeof item === 'object') : [],
    extractorErrors: Array.isArray(entry.extractorErrors) ? entry.extractorErrors.filter((item) => item !== null && typeof item === 'object') : [],
    warnings: Array.isArray(entry.warnings) ? entry.warnings.filter((item) => typeof item === 'string') : [],
    truncated: entry.truncated === true,
  }
  // Forward compatibility: a newer build may persist keys this one does not know.
  // Dropping them here would erase a newer build's data on the next save.
  for (const [key, value] of Object.entries(entry ?? {})) {
    if (KNOWN_PROJECT_KEYS.has(key) || RESERVED_PROJECT_IDS.has(key)) continue
    normalized[key] = value
  }
  return normalized
}

/** Per-project settings = defaults + overrides, clamped. */
function effectiveSettings(overrides) {
  const merged = { ...DEFAULT_SETTINGS, ...(overrides ?? {}) }
  merged.maxFiles = clampInt(merged.maxFiles, 1, 500000, DEFAULT_SETTINGS.maxFiles)
  merged.maxNodes = clampInt(merged.maxNodes, 100, 5000000, DEFAULT_SETTINGS.maxNodes)
  merged.maxFileSizeKb = clampInt(merged.maxFileSizeKb, 8, 51200, DEFAULT_SETTINGS.maxFileSizeKb)
  merged.includeHidden = merged.includeHidden === true
  merged.indexTests = merged.indexTests !== false
  merged.respectGitignore = merged.respectGitignore !== false
  merged.autoIndex = merged.autoIndex === true
  merged.excludes = Array.isArray(merged.excludes)
    ? merged.excludes.filter((pattern) => typeof pattern === 'string' && pattern.trim() !== '')
    : [...DEFAULT_EXCLUDES]
  return merged
}

/** The store: registry + per-project graph files. */
class LoomStore {
  constructor(home = loomHome()) {
    this.home = home
    this.registryPath = join(home, 'registry.json')
    this.settingsPath = join(home, 'settings.json')
    this.registry = { version: REGISTRY_VERSION, projects: Object.create(null), recovery: '' }
    this.settings = { ...DEFAULT_SETTINGS }
    this.loaded = false
    this.loading = null
    this.homeError = ''
    this.queue = serialQueue()
    // Parsed graphs are expensive (hundreds of thousands of nodes) and every
    // query tool would otherwise re-read the file. Keep a few, keyed by the
    // file's mtime+size so an out-of-band write still invalidates the entry.
    this.graphCache = new Map()
    this.graphCacheLimit = 4
  }

  /**
   * Directory that holds one project's files.
   *
   * The id is validated twice on purpose: once at the boundary (HTTP/tools) and
   * once here, because this is the only place that turns an id into a path, and
   * `removeProject` below turns a path into a recursive delete.
   */
  projectDir(projectId) {
    if (!isValidProjectId(projectId)) throw new Error(`invalid project id: ${String(projectId)}`)
    const projectsRoot = join(this.home, 'projects')
    const dir = join(projectsRoot, projectId)
    if (!isInside(projectsRoot, dir) || resolve(dir) === resolve(projectsRoot)) {
      throw new Error(`project id escapes the store: ${String(projectId)}`)
    }
    return dir
  }

  /** Path of one project's graph payload. */
  graphPath(projectId) {
    return join(this.projectDir(projectId), 'graph.json')
  }

  /**
   * Load registry + settings once; never throws on a corrupt file.
   *
   * Concurrent callers share one attempt. The panel mounts with `void
   * store.load()` and the first request calls `load()` again, so without this
   * both saw `loaded === false` and ran the whole body twice — which appended
   * the recovery note twice and read every file twice.
   */
  async load() {
    if (this.loaded) return this
    if (this.loading !== null) return this.loading
    this.loading = this.#loadOnce()
    try {
      await this.loading
    } finally {
      this.loading = null
    }
    return this
  }

  async #loadOnce() {
    // A home that cannot be created is the same class of failure as a registry
    // that cannot be written: the plugin must still answer. Left unguarded, the
    // mkdir rejected the load and every route answered 400 with a raw errno
    // string (`ENOTDIR: not a directory, mkdir '…'`), which is what a read-only
    // profile or a locked parent folder produces.
    try {
      await mkdir(this.home, { recursive: true })
    } catch (error) {
      this.homeError = errorText(error)
      this.registry.recovery = `the store folder could not be created (${this.homeError}); nothing can be saved until it is writable`
      this.loaded = true
      return this
    }
    let reconciledRuns = 0
    const registry = await this.#readJsonQuarantined(this.registryPath, 'registry')
    if (registry && typeof registry === 'object' && registry.projects && typeof registry.projects === 'object') {
      const projects = Object.create(null)
      for (const [id, entry] of Object.entries(registry.projects)) {
        const normalized = normalizeProjectEntry({ ...entry, id })
        if (normalized !== undefined) projects[id] = normalized
      }
      this.registry = {
        // Unknown top-level keys belong to other/newer builds; keep them.
        ...registry,
        version: REGISTRY_VERSION,
        projects,
        recovery: typeof registry.recovery === 'string' ? registry.recovery : '',
      }
      // A run that was in flight when the process died leaves `status:indexing`
      // behind, and nothing else ever clears it: the panel then shows a card
      // that claims to be indexing forever, with an empty graph. No run can
      // survive a restart, so any such row is stale by definition.
      let reconciled = 0
      for (const entry of Object.values(projects)) {
        if (entry.status !== 'indexing') continue
        entry.status = 'error'
        entry.error = 'the index run was interrupted before it finished (the process stopped); re-index to rebuild it'
        entry.updatedAt = nowMs()
        reconciled += 1
      }
      if (reconciled > 0) {
        this.registry.recovery = `${reconciled} interrupted index run(s) were marked as failed; re-index to rebuild them`
        reconciledRuns = reconciled
      }
    }
    const settings = await this.#readJsonQuarantined(this.settingsPath, 'settings')
    if (settings && typeof settings === 'object') {
      this.settings = effectiveSettings({ ...settings, ...(settings.excludes === undefined ? {} : { excludes: settings.excludes }) })
    }
    // Write the correction back so a later start does not read `indexing` again.
    // Best effort on purpose: this runs while the store is still loading, and a
    // store that cannot be written (read-only, or held open by another process)
    // must degrade, not fail. A rejected persist here used to leave `loaded`
    // false, so every route and every tool re-ran the failing load forever and
    // answered 400 with a raw EPERM rename string. The in-memory correction is
    // already right; the next successful write persists it.
    if (reconciledRuns > 0) {
      try {
        await this.persist()
      } catch (error) {
        // Append once. `load()` memoises the attempt, so a racing caller no
        // longer reaches this line twice; this check is the second lock, for any
        // future path that re-enters. The note is not a fact that happened twice.
        const note = `the correction could not be written back: ${errorText(error)}`
        if (!this.registry.recovery.includes('the correction could not be written back')) {
          this.registry.recovery = `${this.registry.recovery} (${note})`
        }
      }
    }
    this.loaded = true
    return this
  }

  /** Read JSON; on a parse failure move the file aside and report it once. */
  async #readJsonQuarantined(file, label) {
    try {
      const text = await readFile(file, 'utf8')
      if (text.trim() === '') return undefined
      return JSON.parse(text)
    } catch (error) {
      if (error && error.code === 'ENOENT') return undefined
      const target = `${file}.corrupt-${nowMs()}`
      try {
        await rename(file, target)
        this.registry.recovery = `${label} was unreadable (${errorText(error)}); moved to ${basename(target)}`
      } catch {
        this.registry.recovery = `${label} was unreadable (${errorText(error)}); could not quarantine it`
      }
      return undefined
    }
  }

  /** Persist the registry (serialised, atomic). */
  persist() {
    return this.#write(this.registryPath, { ...this.registry, version: REGISTRY_VERSION, projects: this.registry.projects, recovery: this.registry.recovery })
  }

  /** Persist settings. */
  persistSettings() {
    return this.#write(this.settingsPath, { ...this.settings })
  }

  /**
   * One write path, so an unwritable home says why once instead of every caller
   * surfacing its own `ENOTDIR: not a directory, mkdir '…'` string.
   */
  #write(file, payload) {
    if (this.homeError !== '') {
      return Promise.reject(new Error(`the store folder cannot be created (${this.homeError}); make it writable or point DSH_HOME elsewhere`))
    }
    return this.queue(() => writeJsonAtomic(file, payload))
  }

  /** All project entries, newest index first. */
  listProjects() {
    return Object.values(this.registry.projects).sort(
      (left, right) => (right.lastIndexedAt || right.updatedAt) - (left.lastIndexedAt || left.updatedAt),
    )
  }

  /** One project entry or undefined. */
  getProject(projectId) {
    return this.registry.projects[projectId]
  }

  /** Find a project by id, root path, or name (case-insensitive). */
  findProject(reference) {
    const value = String(reference ?? '').trim()
    if (value === '') return undefined
    const direct = this.registry.projects[value]
    if (direct !== undefined) return direct
    const asPath = resolve(value)
    for (const entry of Object.values(this.registry.projects)) {
      if (entry.root !== '' && resolve(entry.root) === asPath) return entry
    }
    const lower = value.toLowerCase()
    return Object.values(this.registry.projects).find((entry) => entry.name.toLowerCase() === lower)
  }

  /** Insert or replace a project entry and persist. */
  async upsertProject(entry) {
    const normalized = normalizeProjectEntry(entry)
    if (normalized === undefined) {
      const rawId = typeof entry?.id === 'string' ? entry.id : String(entry?.id ?? '')
      throw new Error(
        `project id is not usable as a folder name: "${rawId}" (root: ${entry?.root ?? 'unknown'}); ` +
          'it must match /^[a-z0-9][a-z0-9._-]{0,63}$/',
      )
    }
    normalized.updatedAt = nowMs()
    this.registry.projects[normalized.id] = normalized
    await this.persist()
    return normalized
  }

  /** Apply a patch to one project and persist. */
  async patchProject(projectId, patch) {
    const entry = this.registry.projects[projectId]
    if (entry === undefined) throw new Error(`unknown project: ${projectId}`)
    const next = normalizeProjectEntry({ ...entry, ...patch, id: projectId })
    if (next === undefined) throw new Error(`project id is not usable as a folder name: "${projectId}"`)
    next.updatedAt = nowMs()
    this.registry.projects[projectId] = next
    await this.persist()
    return next
  }

  /** Delete a project and its graph directory. */
  async removeProject(projectId) {
    delete this.registry.projects[projectId]
    this.graphCache.delete(projectId)
    await this.persist()
    await rm(this.projectDir(projectId), { recursive: true, force: true })
  }

  /** Read one project graph; a corrupt payload is quarantined, not fatal. */
  async readGraph(projectId) {
    const file = this.graphPath(projectId)
    let text
    try {
      text = await readFile(file, 'utf8')
    } catch (error) {
      if (error && error.code === 'ENOENT') return undefined
      throw error
    }
    try {
      return LoomGraph.fromJSON(JSON.parse(text))
    } catch (error) {
      const target = `${file}.corrupt-${nowMs()}`
      try {
        await rename(file, target)
      } catch {
        // best effort
      }
      const message = `graph payload was unreadable (${errorText(error)}); quarantined as ${basename(target)}`
      await this.patchProject(projectId, { status: 'error', error: message }).catch(() => undefined)
      return undefined
    }
  }

  /**
   * Cached graph for a project. The cache entry is only reused while the file's
   * mtime+size match the values recorded when it was parsed, so a graph written
   * by another process (or a rebuild) is never served stale.
   */
  async openGraph(projectId) {
    const cached = this.graphCache.get(projectId)
    if (cached !== undefined && cached.signature === (await this.#graphSignature(projectId))) {
      // Refresh recency for the LRU.
      this.graphCache.delete(projectId)
      this.graphCache.set(projectId, cached)
      return cached.graph
    }
    const graph = await this.readGraph(projectId)
    if (graph === undefined) {
      this.graphCache.delete(projectId)
      return undefined
    }
    this.#rememberGraph(projectId, graph, await this.#graphSignature(projectId))
    return graph
  }

  /** Drop one project's cached graph (after a write, or on demand). */
  forgetGraph(projectId) {
    this.graphCache.delete(projectId)
  }

  /** mtime+size of the graph file; "missing" when it is not there yet. */
  async #graphSignature(projectId) {
    try {
      const info = await stat(this.graphPath(projectId))
      return `${info.mtimeMs}:${info.size}`
    } catch {
      return 'missing'
    }
  }

  /** Insert into the LRU, evicting the least recently used entry. */
  #rememberGraph(projectId, graph, signature) {
    this.graphCache.delete(projectId)
    this.graphCache.set(projectId, { graph, signature })
    while (this.graphCache.size > this.graphCacheLimit) {
      const oldest = this.graphCache.keys().next().value
      this.graphCache.delete(oldest)
    }
  }

  /** Persist one project graph (serialised, atomic). */
  writeGraph(projectId, graph) {
    const file = this.graphPath(projectId)
    const payload = graph.toJSON()
    // The new payload replaces whatever the cache holds, whether or not the
    // rename lands, a stale graph is worse than a re-read.
    this.graphCache.delete(projectId)
    return this.queue(async () => {
      await mkdir(dirname(file), { recursive: true })
      return writeJsonAtomic(file, payload)
    })
  }

  /** Update settings (merged with defaults) and persist. */
  async saveSettings(patch) {
    this.settings = effectiveSettings({ ...this.settings, ...(patch ?? {}) })
    await this.persistSettings()
    return this.settings
  }

  /** A compact status payload for /status and list_projects. */
  status() {
    return {
      home: this.home,
      version: productVersion(),
      recovery: this.registry.recovery,
      // Empty unless the store folder itself could not be created; the panel
      // reads it to explain why nothing can be saved.
      homeError: this.homeError,
      settings: this.settings,
      projects: this.listProjects(),
    }
  }
}
