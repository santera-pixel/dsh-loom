// Loom host half — the query engine shared by tools and routes.
//
// Everything here is read-only over an in-memory LoomGraph (plus the repository
// on disk for snippets and text search). The tools are thin wrappers: they parse
// arguments, call one of these, and render the result for the model.

/** Cheap field-score weights for the name/qname/file match. */
const SEARCH_WEIGHTS = Object.freeze({ exact: 6, prefix: 4, word: 3, substring: 1.5 })

/** Which node properties are searched for free text. */
const SEARCHABLE_PROPERTIES = Object.freeze(['signature', 'doc', 'description', 'text'])

/** Split a query into words, lowercased, punctuation dropped. */
function searchTerms(query) {
  return String(query ?? '')
    .toLowerCase()
    .split(/[^a-z0-9_$@.-]+/)
    .map((term) => term.trim())
    .filter((term) => term.length > 0)
}

/** Score one node against the terms; 0 means no match. */
function scoreNode(node, terms, phrase) {
  let score = 0
  const name = node.name.toLowerCase()
  const qname = node.qname.toLowerCase()
  const file = String(node.file ?? '').toLowerCase()
  const haystack = SEARCHABLE_PROPERTIES.map((key) => String(node.props?.[key] ?? '')).join(' ').toLowerCase()

  if (phrase !== '' && (name === phrase || qname === phrase)) score += SEARCH_WEIGHTS.exact
  if (phrase !== '' && name.startsWith(phrase)) score += SEARCH_WEIGHTS.prefix
  if (phrase !== '' && qname.includes(phrase)) score += SEARCH_WEIGHTS.substring
  if (phrase !== '' && haystack.includes(phrase)) score += SEARCH_WEIGHTS.substring

  for (const term of terms) {
    if (name === term) score += SEARCH_WEIGHTS.exact
    else if (name.startsWith(term)) score += SEARCH_WEIGHTS.prefix
    else if (name.includes(term)) score += SEARCH_WEIGHTS.word
    if (qname.includes(term)) score += SEARCH_WEIGHTS.substring
    if (file.includes(term)) score += SEARCH_WEIGHTS.substring * 0.5
    if (haystack.includes(term)) score += SEARCH_WEIGHTS.substring * 0.5
  }
  return score
}

/**
 * Rank nodes for a text query.
 * @returns {{ query: string, terms: string[], total: number, results: Array<{ node: object, score: number }> }}
 */
function searchGraph(graph, options = {}) {
  const query = String(options.query ?? '').trim()
  const limit = clampInt(options.limit, 1, 200, 30)
  const labelFilter = new Set(Array.isArray(options.labels) ? options.labels : [])
  const terms = searchTerms(query)
  const phrase = query.toLowerCase()
  const scored = []
  if (terms.length === 0) return { query, terms, total: 0, results: [] }
  for (const node of graph.nodes.values()) {
    if (labelFilter.size > 0 && !labelFilter.has(node.label)) continue
    const score = scoreNode(node, terms, phrase)
    if (score > 0) scored.push({ node, score })
  }
  scored.sort((left, right) => right.score - left.score || left.node.qname.localeCompare(right.node.qname))
  return { query, terms, total: scored.length, results: scored.slice(0, limit) }
}

/**
 * Read a symbol's source from disk with context lines.
 * @returns {Promise<{ node: object, file: string, startLine: number, endLine: number, text: string } | undefined>}
 */
async function getCodeSnippet(graph, root, reference, options = {}) {
  const node = graph.resolveNode(reference)
  if (node === undefined || node.file === '') return undefined
  const context = clampInt(options.context, 0, 40, 3)
  const absolute = resolve(root, node.file)
  const text = await readFile(absolute, 'utf8').catch(() => undefined)
  if (text === undefined) return undefined
  const lines = text.split(/\r?\n/)
  const from = Math.max(1, node.line - context)
  const to = Math.min(lines.length, (node.endLine || node.line) + context)
  return {
    node,
    file: node.file,
    startLine: from,
    endLine: to,
    text: lines.slice(from - 1, to).join('\n'),
  }
}

/**
 * Regex or literal search across indexed files.
 * @returns {Promise<{ pattern: string, scanned: number, matches: Array<{ file: string, line: number, text: string }> }>}
 */
async function searchCode(graph, root, options = {}) {
  const pattern = String(options.pattern ?? '')
  if (pattern === '') return { pattern, scanned: 0, matches: [] }
  const limit = clampInt(options.limit, 1, 500, 80)
  let matcher
  try {
    matcher = new RegExp(pattern, options.regex === true ? (options.caseSensitive === true ? 'g' : 'gi') : 'g')
  } catch (error) {
    throw new Error(`invalid pattern: ${errorText(error)}`)
  }
  const literal = options.regex === true ? pattern : escapeRegExp(pattern)
  if (options.regex !== true) {
    matcher = new RegExp(literal, options.caseSensitive === true ? 'g' : 'gi')
  }
  const matches = []
  let scanned = 0
  for (const file of graph.files()) {
    if (matches.length >= limit) break
    scanned += 1
    const text = await readFile(resolve(root, file), 'utf8').catch(() => undefined)
    if (text === undefined) continue
    const lines = text.split(/\r?\n/)
    for (let index = 0; index < lines.length; index += 1) {
      matcher.lastIndex = 0
      if (!matcher.test(lines[index])) continue
      matches.push({ file, line: index + 1, text: trimText(lines[index], 240) })
      if (matches.length >= limit) break
    }
  }
  return { pattern, scanned, matches }
}

/** Outline of one file in source order. */
function outlineFile(graph, file) {
  const normalized = normalizeRel(file)
  const nodes = graph.nodesInFile(normalized)
  return { file: normalized, symbols: nodes }
}

/** Callers, callees and structural edges around one symbol. */
function symbolRelations(graph, reference) {
  const node = graph.resolveNode(reference)
  if (node === undefined) return undefined
  return {
    node,
    callers: graph.callers(node.id).map((entry) => entry.node),
    callees: graph.callees(node.id).map((entry) => entry.node),
    outgoing: graph.outgoing(node.id).map((entry) => entry),
    incoming: graph.incoming(node.id).map((entry) => entry),
  }
}
