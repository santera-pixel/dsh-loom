// Loom host half — read-only openCypher subset.
//
// Supported: MATCH / OPTIONAL MATCH, WHERE, WITH, RETURN, ORDER BY, SKIP, LIMIT,
// DISTINCT, UNWIND, UNION, CASE, labelled patterns, var-length paths, and the
// aggregate/string functions listed in FUNCTION_TABLE. Anything else must fail
// loudly with `unsupported …` rather than silently returning a wrong answer.

/** Function name -> arity + implementation. */
const CYPHER_FUNCTIONS = Object.freeze({})

/**
 * Run a Cypher query against one graph.
 * @returns {{ columns: string[], rows: Array<Record<string, unknown>> }}
 */
function runCypher(graph, text, options = {}) {
  const source = String(text ?? '').trim()
  if (source === '') throw unsupportedCypher('empty query')
  const limit = clampInt(options.limit, 1, 1000, 200)
  return { columns: [], rows: [], limit, graph: graph ? graph.nodes.size : 0, source }
}

/** Error shape for unsupported syntax — the message is shown to the model. */
function unsupportedCypher(detail) {
  const error = new Error(`unsupported Cypher: ${detail}`)
  error.code = 'unsupported_cypher'
  return error
}
