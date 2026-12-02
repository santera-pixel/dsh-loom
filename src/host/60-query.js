// Loom host half, the query engine shared by tools and routes.
//
// The engine exists to beat `grep`: an agent asks for a symbol, not for the fifty
// places its name also appears. Ranking therefore has to be explainable, every
// result carries `why`, so the caller can see which field produced the match , 
// and deterministic, so repeated calls in one session agree on the order.
//
// Everything here is read-only over an in-memory LoomGraph (plus the repository
// on disk for snippets and text search). The tools are thin wrappers.

/**
 * Score tiers.
 *
 * The order is deliberate: an exact name beats a name prefix, which beats a
 * word-boundary hit, which beats a bare substring. The camel/snake tier sits
 * below substring on purpose, `projcard` matching `ProjectCard` is a useful
 * guess, but a node that literally contains `projcard` is a better answer.
 */
const QUERY_WEIGHTS = Object.freeze({
  nameExact: 10,
  namePrefix: 7,
  wordExact: 6,
  wordPrefix: 5,
  nameSubstring: 3,
  qnameTerm: 1.5,
  signatureTerm: 1.5,
  docTerm: 1,
  fileTerm: 1,
  phraseExact: 14,
  phrasePrefix: 8,
  phraseSubstring: 5,
  phraseQName: 2,
  segment: 9,
  segmentFinish: 2,
  initials: 5,
  exported: 1.5,
  declaration: 1.5,
  popularity: 0.35,
  popularityCap: 3,
  testPenalty: 0.7,
})

/** Labels that declare something, and therefore outrank a member on a tie. */
const DECLARATION_LABELS = Object.freeze(new Set(['Class', 'Interface', 'Function', 'Trait', 'Struct', 'Enum', 'Module', 'Type']))

/** Incoming edges that make a symbol "used" (the popularity signal). */
const CALLER_EDGES = Object.freeze(new Set(['CALLS', 'CALL_REFERENCE', 'USAGE']))

/** Maximum nodes one search will score; beyond this a graph is too big to scan. */
const MAX_SCAN_NODES = 400_000

/** Max bytes read from one file by searchCode; larger files are skipped. */
const SEARCH_CODE_MAX_BYTES = 2_000_000

/** One result line in searchCode is trimmed to this many characters. */
const SEARCH_CODE_LINE_CHARS = 240

/** A file whose first bytes contain NUL is binary, not source. */
const BINARY_PROBE_BYTES = 8192

/**
 * Split an identifier-ish string into lowercase words.
 *
 * This is what makes camelCase, snake_case and kebab-case comparable:
 * `castAll`, `cast_all` and `cast-all` all become `['cast', 'all']`, so one
 * query spells the same symbol three ways.
 */
function splitWords(value) {
  return String(value ?? '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9$@]+/)
    .filter((word) => word !== '')
}

/** Words joined with every separator removed (`cast_all` -> `castall`). */
function compactOf(value) {
  return splitWords(value).join('')
}

/** Unique query words, in query order. */
function searchTerms(query) {
  const seen = new Set()
  const terms = []
  for (const word of splitWords(query)) {
    if (seen.has(word)) continue
    seen.add(word)
    terms.push(word)
  }
  return terms
}

/** First character of each word (`ProjectCard` -> `pc`). */
function initialsOf(words) {
  return words.map((word) => word[0] ?? '').join('')
}

/**
 * How many consecutive words of `words` are needed to spell `needle` as a
 * sequence of word prefixes.
 *
 * `projcard` + `['project', 'card']` -> 2; `castall` + `['cast', 'all']` -> 2.
 * Returns 0 when the needle cannot be covered. Words that do not start a match
 * are skipped, but a gap *inside* a match ends it, otherwise the tier would
 * match almost anything.
 */
function segmentCoverage(needle, words) {
  if (needle.length < 2 || words.length === 0) return 0
  let index = 0
  let used = 0
  for (const word of words) {
    if (index >= needle.length) break
    const remaining = needle.length - index
    const max = Math.min(word.length, remaining)
    let take = 0
    while (take < max && needle[index + take] === word[take]) take += 1
    if (take === 0) {
      if (used === 0) continue
      break
    }
    // A one-character chunk is noise unless it finishes the word or the needle.
    if (take < 2 && take < word.length && take < remaining) continue
    index += take
    used += 1
  }
  return index >= needle.length ? used : 0
}

/** True when the path looks like a test file (`tests/`, `*.test.js`, `_test.py`). */
function isTestFile(file) {
  const value = String(file ?? '').toLowerCase()
  if (value === '') return false
  if (/(^|\/)(__tests__|tests?|specs?)\//.test(value)) return true
  if (/\.(test|spec|e2e)\.[^/]+$/.test(value)) return true
  return /(^|\/)[^/]*_test\.[^/]+$/.test(value)
}

/** Add a reason once, keeping the list readable for the model. */
function pushWhy(why, text) {
  if (why.length >= 6 || why.includes(text)) return
  why.push(text)
}

/** All nodes of a graph, tolerating a missing or non-Map `nodes` field. */
function graphNodes(graph) {
  const nodes = graph === null || graph === undefined ? undefined : graph.nodes
  if (nodes instanceof Map) return nodes.values()
  if (Array.isArray(nodes)) return nodes
  return []
}

/** Node count without iterating. */
function graphNodeCount(graph) {
  const nodes = graph === null || graph === undefined ? undefined : graph.nodes
  if (nodes instanceof Map) return nodes.size
  if (Array.isArray(nodes)) return nodes.length
  return 0
}

/** First qualified-name segment: the project id. */
function projectOf(node) {
  const qname = String(node.qname ?? '')
  const dot = qname.indexOf('.')
  return dot === -1 ? qname : qname.slice(0, dot)
}

/** Path filter: a glob when the spec has wildcards, otherwise a path prefix. */
function fileMatcher(spec) {
  const value = typeof spec === 'string' ? spec.trim() : ''
  if (value === '') return () => true
  const normalized = normalizeRel(value)
  if (/[*?{]/.test(normalized)) {
    const matcher = compileGlobs([normalized])
    return (file) => matcher(file)
  }
  const plain = normalized.endsWith('/') ? normalized.slice(0, -1) : normalized
  const prefix = `${plain}/`
  const basenameOnly = plain.includes('/') === false
  return (file) => file === plain || file.startsWith(prefix) || (basenameOnly && file.endsWith(`/${plain}`))
}

/** Incoming edges of a node, without trusting the graph to implement anything. */
function incomingEdges(graph, node) {
  if (graph === null || graph === undefined) return []
  if (graph.in instanceof Map) {
    const list = graph.in.get(node.id)
    if (Array.isArray(list)) return list
  }
  if (typeof graph.incoming === 'function') {
    try {
      const list = graph.incoming(node.id)
      return Array.isArray(list) ? list : []
    } catch {
      return []
    }
  }
  return []
}

/**
 * Score one node against the query.
 *
 * Returns `{ score, why }`; a score of 0 means "no reason to show this node".
 * The whole-query phrase tiers run first because `cast all` matching `castAll`
 * is a stronger signal than two independent word hits that happen to coexist.
 */
function scoreNode(graph, node, terms, phrase, compactPhrase, mentionsTest) {
  const why = []
  let score = 0
  const name = String(node.name ?? '')
  const nameLower = name.toLowerCase()
  const nameWords = splitWords(name)
  const nameCompact = nameWords.join('')
  const qnameLower = String(node.qname ?? '').toLowerCase()
  const fileLower = String(node.file ?? '').toLowerCase()
  const props = node.props !== null && typeof node.props === 'object' ? node.props : {}
  const signature = String(props.signature ?? '').toLowerCase()
  const doc = `${props.doc ?? ''} ${props.description ?? ''}`.toLowerCase()

  if (phrase !== '') {
    if (nameCompact !== '' && nameCompact === compactPhrase) {
      score += QUERY_WEIGHTS.phraseExact
      pushWhy(why, `name = "${name}"`)
    } else if (nameCompact.startsWith(compactPhrase) || nameLower.startsWith(phrase)) {
      score += QUERY_WEIGHTS.phrasePrefix
      pushWhy(why, 'name prefix')
    } else if (nameLower.includes(phrase)) {
      score += QUERY_WEIGHTS.phraseSubstring
      pushWhy(why, 'name contains')
    }
    if (qnameLower.includes(phrase)) {
      score += QUERY_WEIGHTS.phraseQName
      pushWhy(why, 'qname contains')
    }
  }

  let nameLiteralHit = false
  for (const term of terms) {
    if (nameLower === term) {
      score += QUERY_WEIGHTS.nameExact
      nameLiteralHit = true
      pushWhy(why, `name = "${name}"`)
    } else if (nameLower.startsWith(term)) {
      score += QUERY_WEIGHTS.namePrefix
      nameLiteralHit = true
      pushWhy(why, `name starts with "${term}"`)
    } else if (nameWords.includes(term)) {
      score += QUERY_WEIGHTS.wordExact
      nameLiteralHit = true
      pushWhy(why, `name word "${term}"`)
    } else if (term.length >= 2 && nameWords.some((word) => word.startsWith(term))) {
      score += QUERY_WEIGHTS.wordPrefix
      nameLiteralHit = true
      pushWhy(why, `name word prefix "${term}"`)
    } else if (nameLower.includes(term)) {
      score += QUERY_WEIGHTS.nameSubstring
      nameLiteralHit = true
      pushWhy(why, `name contains "${term}"`)
    }
    if (qnameLower.includes(term)) score += QUERY_WEIGHTS.qnameTerm
    if (signature !== '' && signature.includes(term)) score += QUERY_WEIGHTS.signatureTerm
    if (doc !== '' && doc.includes(term)) score += QUERY_WEIGHTS.docTerm
    if (fileLower !== '' && fileLower.includes(term)) score += QUERY_WEIGHTS.fileTerm
  }

  // Only fall back to segment spelling when no literal tier matched the name;
  // otherwise `cast` would also collect the fuzzy bonus from `castAll`.
  if (nameLiteralHit === false && nameWords.length > 0) {
    const coverage = segmentCoverage(compactPhrase, nameWords)
    if (coverage > 0) {
      score += QUERY_WEIGHTS.segment * Math.min(1, coverage / Math.max(1, nameWords.length)) + QUERY_WEIGHTS.segmentFinish
      pushWhy(why, `camel/snake match (${coverage} segment${coverage === 1 ? '' : 's'})`)
    } else if (compactPhrase.length >= 2 && nameWords.length >= 2 && initialsOf(nameWords) === compactPhrase) {
      score += QUERY_WEIGHTS.initials
      pushWhy(why, 'initials match')
    }
  }

  if (score <= 0) return { score: 0, why }

  if (props.exported === true) {
    score += QUERY_WEIGHTS.exported
    pushWhy(why, 'exported')
  }
  if (DECLARATION_LABELS.has(node.label)) {
    score += QUERY_WEIGHTS.declaration
    pushWhy(why, 'declaration')
  }

  const incoming = incomingEdges(graph, node)
  if (incoming.length > 0) {
    score += Math.min(QUERY_WEIGHTS.popularityCap, incoming.length * QUERY_WEIGHTS.popularity)
    const callers = incoming.filter((edge) => edge !== null && typeof edge === 'object' && CALLER_EDGES.has(edge.type)).length
    if (callers > 0) pushWhy(why, `${callers} caller${callers === 1 ? '' : 's'}`)
    else pushWhy(why, `${incoming.length} incoming link${incoming.length === 1 ? '' : 's'}`)
  }

  if (mentionsTest === false && isTestFile(node.file)) {
    score *= QUERY_WEIGHTS.testPenalty
    pushWhy(why, 'test file (penalized)')
  }

  return { score, why }
}

/** Locale-independent text comparison, so the order never depends on the host. */
function compareText(left, right) {
  const a = String(left ?? '')
  const b = String(right ?? '')
  if (a === b) return 0
  return a < b ? -1 : 1
}

/**
 * Rank nodes for a text query.
 *
 * @param {object} graph LoomGraph (or any object with a `nodes` Map/array)
 * @param {{ query?: string, limit?: number, labels?: string[], kinds?: string[], project?: string, file?: string, exportedOnly?: boolean }} [options]
 * @returns {{ query: string, terms: string[], total: number, took: number, scanned: number, truncated: boolean, results: Array<{ node: object, score: number, why: string[] }> }}
 */
function searchGraph(graph, options = {}) {
  const started = nowMs()
  const settings = options !== null && typeof options === 'object' ? options : {}
  const query = String(settings.query ?? '').trim()
  const limit = clampInt(settings.limit, 0, 200, 30)
  const terms = searchTerms(query)
  const phrase = query.toLowerCase()
  const compactPhrase = terms.join('')
  const result = {
    query,
    terms,
    total: 0,
    took: 0,
    scanned: 0,
    truncated: false,
    results: [],
  }
  if (terms.length === 0 || limit === 0) {
    result.took = Math.max(0, nowMs() - started)
    return result
  }

  const labelFilter = new Set(
    [...(Array.isArray(settings.labels) ? settings.labels : []), ...(Array.isArray(settings.kinds) ? settings.kinds : [])].filter(
      (value) => typeof value === 'string' && value !== '',
    ),
  )
  const exportedOnly = settings.exportedOnly === true
  const project = settings.project === undefined || settings.project === null ? '' : String(settings.project).trim().toLowerCase()
  const matchesFile = fileMatcher(settings.file)
  const mentionsTest = terms.some((term) => term === 'test' || term === 'tests' || term === 'spec' || term === 'specs')
  const scored = []
  let scanned = 0

  for (const node of graphNodes(graph)) {
    if (scanned >= MAX_SCAN_NODES) break
    scanned += 1
    if (node === null || typeof node !== 'object') continue
    if (labelFilter.size > 0 && !labelFilter.has(node.label)) continue
    if (exportedOnly && (node.props === null || typeof node.props !== 'object' || node.props.exported !== true)) continue
    if (project !== '' && projectOf(node).toLowerCase() !== project) continue
    if (!matchesFile(String(node.file ?? ''))) continue
    const entry = scoreNode(graph, node, terms, phrase, compactPhrase, mentionsTest)
    if (entry.score <= 0) continue
    scored.push({ node, score: entry.score, why: entry.why })
  }

  scored.sort(
    (left, right) => right.score - left.score || compareText(left.node.qname, right.node.qname) || compareText(left.node.id, right.node.id),
  )

  result.total = scored.length
  result.scanned = scanned
  result.truncated = graphNodeCount(graph) > scanned
  result.took = Math.max(0, nowMs() - started)
  result.results = scored.slice(0, limit).map((entry) => ({
    node: entry.node,
    score: Math.round(entry.score * 1000) / 1000,
    why: entry.why,
  }))
  return result
}

/** Resolve a reference without letting a hostile graph throw out of the query layer. */
function resolveSafely(graph, reference) {
  if (graph === null || graph === undefined || typeof graph.resolveNode !== 'function') return undefined
  try {
    return graph.resolveNode(reference)
  } catch {
    return undefined
  }
}

/** Absolute path for a graph-relative file, or undefined when it escapes root. */
function safeAbsolute(root, file) {
  if (typeof root !== 'string' || root === '') return undefined
  const relativeFile = String(file ?? '')
  if (relativeFile === '') return undefined
  const absolute = resolve(root, relativeFile)
  if (isInside(root, absolute) === false) return undefined
  return absolute
}

/**
 * Like `safeAbsolute`, but resolves reparse points (symlinks, junctions) first.
 *
 * `safeAbsolute` is a lexical check, so a graph node naming `link/secret.txt`
 * where `link` is a junction reads outside the root even though the walker
 * refuses to index such a directory. Anything that opens a file goes through
 * this variant.
 */
async function safeAbsoluteReal(root, file) {
  const absolute = safeAbsolute(root, file)
  if (absolute === undefined) return undefined
  try {
    const [realRoot, realFile] = await Promise.all([realpath(root), realpath(absolute)])
    return isInside(realRoot, realFile) ? realFile : undefined
  } catch {
    return undefined
  }
}

/** Read a file as text; undefined when unreadable, `binary` when it has NUL bytes. */
async function readTextSafe(absolute) {
  try {
    const buffer = await readFile(absolute)
    const head = buffer.subarray(0, Math.min(buffer.length, BINARY_PROBE_BYTES))
    if (head.includes(0)) return { text: '', binary: true, bytes: buffer.length }
    return { text: buffer.toString('utf8'), binary: false, bytes: buffer.length }
  } catch {
    return undefined
  }
}

/** Cut text at a UTF-8 byte budget without splitting a character. */
function clampTextBytes(text, maxBytes) {
  const value = String(text ?? '')
  if (Buffer.byteLength(value, 'utf8') <= maxBytes) return { text: value, truncated: false }
  let end = Math.min(value.length, maxBytes)
  while (end > 0 && Buffer.byteLength(value.slice(0, end), 'utf8') > maxBytes) end -= 1
  return { text: value.slice(0, Math.max(0, end)), truncated: true }
}

/**
 * Read a symbol's source from disk with context lines.
 *
 * The node's `file` is repository-relative, so the read is clamped under `root`
 *, a graph carrying `../` must never turn a snippet request into an arbitrary
 * file read.
 *
 * @returns {Promise<{ node: object, file: string, startLine: number, endLine: number, text: string, truncated: boolean } | undefined>}
 */
async function getCodeSnippet(graph, root, reference, options = {}) {
  const settings = options !== null && typeof options === 'object' ? options : {}
  // `path/to/file.js:42` reads that file directly, whether or not a symbol
  // starts on that line.
  const fileLine = /^(.+):(\d+)$/.exec(String(reference ?? '').trim())
  if (fileLine !== null) {
    const target = toPosix(fileLine[1].trim())
    const absolute = await safeAbsoluteReal(root, target)
    if (absolute === undefined) return undefined
    const read = await readTextSafe(absolute)
    if (read === undefined || read.binary) return undefined
    const context = clampInt(settings.context, 0, 40, 3)
    const maxBytes = clampInt(settings.maxBytes, 0, 5_000_000, 200_000)
    const lines = read.text.split(/\r?\n/)
    const line = clampInt(Number(fileLine[2]), 1, Math.max(1, lines.length), 1)
    const startLine = Math.max(1, line - context)
    const endLine = Math.min(lines.length, line + context)
    const clipped = clampTextBytes(lines.slice(startLine - 1, endLine).join('\n'), maxBytes)
    return { node: undefined, file: target, line, startLine, endLine, text: clipped.text, truncated: clipped.truncated }
  }
  const node = resolveSafely(graph, reference)
  if (node === undefined) return undefined
  const file = String(node.file ?? '')
  if (file === '') return undefined
  const absolute = await safeAbsoluteReal(root, file)
  if (absolute === undefined) return undefined
  const context = clampInt(settings.context, 0, 40, 3)
  const maxBytes = clampInt(settings.maxBytes, 0, 5_000_000, 200_000)
  const read = await readTextSafe(absolute)
  if (read === undefined || read.binary) return undefined
  const lines = read.text.split(/\r?\n/)
  const declared = clampInt(node.line, 0, Number.MAX_SAFE_INTEGER, 0)
  const last = clampInt(node.endLine, 0, Number.MAX_SAFE_INTEGER, 0) || declared
  const startLine = Math.max(1, Math.min(lines.length, declared) - context)
  const endLine = Math.min(lines.length, Math.max(declared, last) + context)
  const body = lines.slice(startLine - 1, endLine).join('\n')
  const clipped = clampTextBytes(body, maxBytes)
  return { node, file, startLine, endLine, text: clipped.text, truncated: clipped.truncated }
}

/**
 * Regex or literal search across the files the graph knows about.
 *
 * A literal pattern is escaped (so `a.js` is not "a" + any char + "js"), an
 * invalid regex is a caller error, and unreadable/binary/oversized files are
 * counted rather than silently dropped.
 *
 * Results page with `offset`: the scan always starts at the first file, because
 * the match order is the graph's file order and there is no cheaper cursor, but
 * only the window `[offset, offset + limit)` is returned. One extra match is
 * collected past the window so `truncated` is a fact rather than a guess, and
 * `nextOffset` is the offset that continues from where this page stopped.
 *
 * @returns {Promise<{ pattern: string, scanned: number, skipped: number, offset: number, limit: number, truncated: boolean, nextOffset: number | null, matches: Array<{ file: string, line: number, text: string, before?: string[], after?: string[] }> }>}
 */
async function searchCode(graph, root, options = {}) {
  const settings = options !== null && typeof options === 'object' ? options : {}
  const pattern = String(settings.pattern ?? '')
  const limit = clampInt(settings.limit, 0, 500, 80)
  const offset = clampInt(settings.offset, 0, 100000, 0)
  const contextLines = clampInt(settings.contextLines, 0, 10, 0)
  const empty = { pattern, scanned: 0, skipped: 0, offset, limit, truncated: false, nextOffset: null, matches: [] }
  if (pattern === '' || limit === 0) return empty

  const flags = settings.caseSensitive === true ? '' : 'i'
  let matcher
  try {
    matcher = new RegExp(settings.regex === true ? pattern : escapeRegExp(pattern), flags)
  } catch (error) {
    throw new Error(`invalid pattern: ${errorText(error)}`)
  }

  const glob = typeof settings.glob === 'string' && settings.glob.trim() !== '' ? compileGlobs([settings.glob]) : undefined
  const files = graph !== null && graph !== undefined && typeof graph.files === 'function' ? graph.files() : []
  const collected = []
  // One past the window: if it fills, there is at least one more match.
  const windowEnd = offset + limit
  let scanned = 0
  let skipped = 0

  for (const file of files) {
    if (collected.length > windowEnd) break
    if (glob !== undefined && !glob(file)) continue
    const absolute = await safeAbsoluteReal(root, file)
    if (absolute === undefined) {
      skipped += 1
      continue
    }
    let size = 0
    try {
      size = (await stat(absolute)).size
    } catch {
      skipped += 1
      continue
    }
    if (size > SEARCH_CODE_MAX_BYTES) {
      skipped += 1
      continue
    }
    const read = await readTextSafe(absolute)
    if (read === undefined || read.binary) {
      skipped += 1
      continue
    }
    scanned += 1
    const lines = read.text.split(/\r?\n/)
    for (let index = 0; index < lines.length && collected.length <= windowEnd; index += 1) {
      if (!matcher.test(lines[index])) continue
      const match = { file, line: index + 1, text: trimText(lines[index], SEARCH_CODE_LINE_CHARS) }
      if (contextLines > 0) {
        match.before = lines.slice(Math.max(0, index - contextLines), index).map((line) => trimText(line, SEARCH_CODE_LINE_CHARS))
        match.after = lines
          .slice(index + 1, Math.min(lines.length, index + 1 + contextLines))
          .map((line) => trimText(line, SEARCH_CODE_LINE_CHARS))
      }
      collected.push(match)
    }
  }

  const truncated = collected.length > windowEnd
  const matches = collected.slice(offset, windowEnd)
  return {
    pattern,
    scanned,
    skipped,
    offset,
    limit,
    truncated,
    nextOffset: truncated ? offset + matches.length : null,
    matches,
  }
}

/** Ancestor symbol names of a node, outermost first (File/Folder stop the walk). */
function scopeChain(graph, node) {
  const names = []
  const seen = new Set([node.id])
  let current = node
  for (let depth = 0; depth < 32; depth += 1) {
    const parentId = current === null || current === undefined ? undefined : current.parent
    if (typeof parentId !== 'string' || parentId === '') break
    if (seen.has(parentId)) break
    seen.add(parentId)
    const parent = typeof graph?.getNode === 'function' ? graph.getNode(parentId) : undefined
    if (parent === undefined || parent === null) break
    current = parent
    if (parent.label === 'File' || parent.label === 'Folder' || parent.label === 'Project') continue
    names.push(String(parent.name ?? ''))
  }
  return names.reverse()
}

/**
 * Outline of one file in source order.
 *
 * Symbols are flattened into a parent-aware list: `scope` is the chain of
 * enclosing symbol names and `depth` its length, so the caller can indent
 * without re-resolving the parent graph. File/Folder nodes are not symbols.
 */
function outlineFile(graph, file, options = {}) {
  const normalized = normalizeRel(file ?? '')
  const nodes = graph !== null && graph !== undefined && typeof graph.nodesInFile === 'function' ? graph.nodesInFile(normalized) : []
  const wantedLabel = typeof options?.label === 'string' && options.label.trim() !== '' ? options.label.trim().toLowerCase() : ''
  const limit = clampInt(options?.limit, 1, 2000, 500)
  const matched = []
  for (const node of nodes) {
    if (node === null || typeof node !== 'object') continue
    if (node.label === 'File' || node.label === 'Folder') continue
    if (wantedLabel !== '' && String(node.label ?? '').toLowerCase() !== wantedLabel) continue
    const scope = scopeChain(graph, node)
    matched.push({
      ...node,
      scope,
      depth: scope.length,
      signature: String(node.props?.signature ?? ''),
    })
  }
  const symbols = matched.length > limit ? matched.slice(0, limit) : matched
  return { file: normalized, count: symbols.length, total: matched.length, truncated: symbols.length < matched.length, symbols }
}

/** Call a graph method, returning [] instead of throwing. */
function listSafely(read) {
  try {
    const value = read()
    return Array.isArray(value) ? value : []
  } catch {
    return []
  }
}

/** Look up an endpoint node, tolerating a graph without getNode. */
function nodeOf(graph, id) {
  if (graph === null || graph === undefined || typeof graph.getNode !== 'function') return undefined
  try {
    return graph.getNode(id)
  } catch {
    return undefined
  }
}

/**
 * Callers, callees and structural edges around one symbol.
 *
 * `outgoing`/`incoming` are the raw edges plus the node on the other end, which
 * is what a caller needs to render "Wizard.cast , CALLS→ helper" without a
 * second lookup.
 */
function symbolRelations(graph, reference) {
  const node = resolveSafely(graph, reference)
  if (node === undefined) return undefined
  const outgoing = listSafely(() => graph.outgoing(node.id))
  const incoming = listSafely(() => graph.incoming(node.id))
  const callers =
    typeof graph.callers === 'function'
      ? listSafely(() => graph.callers(node.id))
      : incoming
          .filter((edge) => edge !== null && typeof edge === 'object' && CALLER_EDGES.has(edge.type))
          .map((edge) => nodeOf(graph, edge.from))
          .filter(Boolean)
  const callees =
    typeof graph.callees === 'function'
      ? listSafely(() => graph.callees(node.id))
      : outgoing
          .filter((edge) => edge !== null && typeof edge === 'object' && CALLER_EDGES.has(edge.type))
          .map((edge) => nodeOf(graph, edge.to))
          .filter(Boolean)
  return {
    node,
    callers,
    callees,
    outgoing: outgoing.map((edge) => ({ ...edge, node: nodeOf(graph, edge.to) })),
    incoming: incoming.map((edge) => ({ ...edge, node: nodeOf(graph, edge.from) })),
  }
}
