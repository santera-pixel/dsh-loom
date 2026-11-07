// Loom host half — a read-only openCypher subset.
//
// The point is not to be a database: it is to let an agent ask structural
// questions ("which functions in the auth module call into the billing
// package?") without learning a bespoke query language. Anything outside the
// subset fails loudly with `unsupported Cypher: …` — silently returning an
// empty result would be a worse lie than an error.

/** Grammar keywords we understand. Anything else with a statement role is refused. */
const CYPHER_KEYWORDS = new Set([
  'MATCH', 'OPTIONAL', 'WHERE', 'RETURN', 'ORDER', 'BY', 'SKIP', 'LIMIT', 'DISTINCT', 'AS',
  'AND', 'OR', 'NOT', 'IN', 'IS', 'NULL', 'TRUE', 'FALSE', 'ASC', 'DESC', 'CONTAINS', 'STARTS', 'ENDS', 'WITH',
])

/** Clauses that exist upstream but are deliberately not implemented yet. */
const CYPHER_REFUSED = {
  WITH: 'WITH (use a single MATCH … RETURN query)',
  UNWIND: 'UNWIND',
  UNION: 'UNION',
  CASE: 'CASE',
  MERGE: 'MERGE (the graph is read-only here)',
  CREATE: 'CREATE (the graph is read-only here)',
  DELETE: 'DELETE (the graph is read-only here)',
  SET: 'SET (the graph is read-only here)',
  REMOVE: 'REMOVE (the graph is read-only here)',
  CALL: 'CALL … YIELD',
  FOREACH: 'FOREACH',
  LOAD: 'LOAD CSV',
}

/** Build the error every unsupported construct throws. */
function unsupportedCypher(detail) {
  const error = new Error(`unsupported Cypher: ${detail}`)
  error.code = 'unsupported_cypher'
  return error
}

// ------------------------------------------------------------------ tokenizer

function cypherTokenize(text) {
  const tokens = []
  let index = 0
  const source = String(text ?? '')
  while (index < source.length) {
    const char = source[index]
    if (char === ' ' || char === '\t' || char === '\n' || char === '\r') {
      index += 1
      continue
    }
    if (char === '-' && source[index + 1] === '-') {
      const end = source.indexOf('\n', index)
      index = end === -1 ? source.length : end + 1
      continue
    }
    if (char === '/' && source[index + 1] === '/') {
      const end = source.indexOf('\n', index)
      index = end === -1 ? source.length : end + 1
      continue
    }
    if (char === "'" || char === '"') {
      const quote = char
      let value = ''
      let cursor = index + 1
      while (cursor < source.length) {
        const current = source[cursor]
        if (current === '\\' && cursor + 1 < source.length) {
          value += source[cursor + 1]
          cursor += 2
          continue
        }
        if (current === quote) break
        value += current
        cursor += 1
      }
      if (cursor >= source.length) throw unsupportedCypher('unterminated string literal')
      tokens.push({ type: 'string', value })
      index = cursor + 1
      continue
    }
    if (char === '`') {
      const end = source.indexOf('`', index + 1)
      if (end === -1) throw unsupportedCypher('unterminated backtick identifier')
      tokens.push({ type: 'ident', value: source.slice(index + 1, end) })
      index = end + 1
      continue
    }
    if (/[0-9]/.test(char)) {
      const match = /^\d+(?:\.\d+)?/.exec(source.slice(index))
      tokens.push({ type: 'number', value: Number(match[0]) })
      index += match[0].length
      continue
    }
    if (/[A-Za-z_$]/.test(char)) {
      const match = /^[A-Za-z_$][\w$]*/.exec(source.slice(index))
      const value = match[0]
      const upper = value.toUpperCase()
      tokens.push({ type: CYPHER_KEYWORDS.has(upper) ? 'keyword' : 'ident', value, upper })
      index += match[0].length
      continue
    }
    const two = source.slice(index, index + 2)
    if (['<=', '>=', '<>', '!=', '=~', '<-', '->', '..'].includes(two)) {
      tokens.push({ type: 'punct', value: two })
      index += 2
      continue
    }
    if ('()[]{}:,.*+-<>|=;'.includes(char)) {
      tokens.push({ type: 'punct', value: char })
      index += 1
      continue
    }
    throw unsupportedCypher(`unexpected character ${JSON.stringify(char)}`)
  }
  tokens.push({ type: 'eof', value: '' })
  return tokens
}

// --------------------------------------------------------------------- parser

class CypherParser {
  constructor(tokens) {
    this.tokens = tokens
    this.index = 0
  }

  peek(offset = 0) {
    return this.tokens[this.index + offset]
  }

  next() {
    const token = this.tokens[this.index]
    this.index += 1
    return token
  }

  isKeyword(word, offset = 0) {
    const token = this.peek(offset)
    return token.type === 'keyword' && token.upper === word
  }

  acceptKeyword(word) {
    if (this.isKeyword(word)) {
      this.index += 1
      return true
    }
    return false
  }

  expectPunct(value) {
    const token = this.peek()
    if (token.type !== 'punct' || token.value !== value) {
      throw unsupportedCypher(`expected '${value}' but found ${describeToken(token)}`)
    }
    this.index += 1
    return token
  }

  parse() {
    // Refuse statement-level clauses before anything else can look like an
    // identifier — `UNWIND x AS y` must fail as "unsupported", not as a parse
    // error three tokens later.
    this.tokens.forEach((token, position) => {
      const word = token.type === 'keyword' ? token.upper : token.type === 'ident' ? token.value.toUpperCase() : ''
      if (word === '') return
      // `STARTS WITH` / `ENDS WITH` reuse the WITH keyword inside a WHERE
      // predicate; only a WITH that opens a clause is the refused form.
      const previous = this.tokens[position - 1]
      const stringPredicate = word === 'WITH' && previous !== undefined && previous.type === 'keyword'
        && (previous.upper === 'STARTS' || previous.upper === 'ENDS')
      if (stringPredicate) return
      if (CYPHER_REFUSED[word] !== undefined) throw unsupportedCypher(CYPHER_REFUSED[word])
    })
    const query = { patterns: [], where: undefined, returns: [], distinct: false, orderBy: [], skip: 0, limit: 0 }
    if (this.acceptKeyword('MATCH')) {
      do {
        query.patterns.push(this.parsePattern())
      } while (this.peek().type === 'punct' && this.peek().value === ',' && this.next())
    }
    if (this.acceptKeyword('WHERE')) query.where = this.parseExpression()
    if (!this.acceptKeyword('RETURN')) throw unsupportedCypher('expected RETURN (only MATCH … RETURN queries are supported)')
    if (this.acceptKeyword('DISTINCT')) query.distinct = true
    do {
      query.returns.push(this.parseReturnItem())
    } while (this.peek().type === 'punct' && this.peek().value === ',' && this.next())
    if (this.acceptKeyword('ORDER')) {
      if (!this.acceptKeyword('BY')) throw unsupportedCypher('ORDER must be followed by BY')
      do {
        const expression = this.parseExpression()
        let direction = 'asc'
        if (this.acceptKeyword('DESC')) direction = 'desc'
        else this.acceptKeyword('ASC')
        query.orderBy.push({ expression, direction })
      } while (this.peek().type === 'punct' && this.peek().value === ',' && this.next())
    }
    if (this.acceptKeyword('SKIP')) query.skip = this.parseCount('SKIP')
    if (this.acceptKeyword('LIMIT')) query.limit = this.parseCount('LIMIT')
    while (this.peek().type === 'punct' && this.peek().value === ';') this.index += 1
    if (this.peek().type !== 'eof') throw unsupportedCypher(`unexpected trailing input: ${describeToken(this.peek())}`)
    return query
  }

  parseCount(clause) {
    const token = this.peek()
    if (token.type !== 'number' || !Number.isInteger(token.value) || token.value < 0) {
      throw unsupportedCypher(`${clause} expects a non-negative integer`)
    }
    this.index += 1
    return token.value
  }

  parsePattern() {
    const pattern = { start: this.parseNodePattern(), hops: [] }
    // A hop is `-` / `->` / `<-`, an optional `[rel]` detail, then an optional
    // closing arrow, then the node. `(a)-->(b)`, `(a)<-[:CALLS]-(b)` and
    // `(a)-[:CALLS]-(b)` must all parse, and the arrow pair decides direction.
    while (true) {
      const token = this.peek()
      if (token.type !== 'punct' || !['-', '->', '<-'].includes(token.value)) break
      this.index += 1
      let direction = token.value === '->' ? 'out' : token.value === '<-' ? 'in' : 'both'
      let rel = { variable: '', types: [], minHops: 1, maxHops: 1 }
      if (this.peek().type === 'punct' && this.peek().value === '[') rel = this.parseRelationshipDetail(rel)
      const tail = this.peek()
      if (tail.type === 'punct' && tail.value === '->') {
        this.index += 1
        direction = 'out'
      } else if (tail.type === 'punct' && tail.value === '<-') {
        this.index += 1
        direction = 'in'
      } else if (tail.type === 'punct' && tail.value === '-') {
        this.index += 1
        if (direction === 'both') direction = 'both'
      } else if (!(tail.type === 'punct' && tail.value === '(')) {
        throw unsupportedCypher(`expected an arrow or a node pattern but found ${describeToken(tail)}`)
      }
      pattern.hops.push({ ...rel, direction, node: this.parseNodePattern() })
    }
    return pattern
  }

  parseRelationshipDetail(rel) {
    this.expectPunct('[')
    if (this.peek().type === 'ident') rel.variable = this.next().value
    while (this.peek().type === 'punct' && this.peek().value === ':') {
      this.index += 1
      const token = this.next()
      if (token.type !== 'ident' && token.type !== 'keyword') throw unsupportedCypher('relationship type expected after :')
      const value = (token.upper ?? token.value).toUpperCase()
      rel.types.push(value)
      while (this.peek().type === 'punct' && this.peek().value === '|') {
        this.index += 1
        if (this.peek().type === 'punct' && this.peek().value === ':') this.index += 1
        const nextToken = this.next()
        if (nextToken.type !== 'ident' && nextToken.type !== 'keyword') throw unsupportedCypher('relationship type expected after |')
        rel.types.push((nextToken.upper ?? nextToken.value).toUpperCase())
      }
    }
    if (this.peek().type === 'punct' && this.peek().value === '*') {
      this.index += 1
      const minToken = this.peek()
      if (minToken.type !== 'number') throw unsupportedCypher('variable-length paths need a numeric bound, e.g. *1..3')
      rel.minHops = this.next().value
      rel.maxHops = rel.minHops
      if (this.peek().type === 'punct' && this.peek().value === '..') {
        this.index += 1
        const maxToken = this.peek()
        if (maxToken.type !== 'number') throw unsupportedCypher('variable-length paths need an upper bound, e.g. *1..3')
        rel.maxHops = this.next().value
      }
      if (rel.maxHops > 6) throw unsupportedCypher('variable-length paths are capped at 6 hops')
      if (rel.minHops < 1 || rel.maxHops < rel.minHops) throw unsupportedCypher('invalid variable-length bound')
    }
    this.expectPunct(']')
    return rel
  }

  parseNodePattern() {
    this.expectPunct('(')
    const node = { variable: '', labels: [], props: {} }
    if (this.peek().type === 'ident') node.variable = this.next().value
    while (this.peek().type === 'punct' && this.peek().value === ':') {
      this.index += 1
      const token = this.next()
      if (token.type !== 'ident' && token.type !== 'keyword') throw unsupportedCypher('label expected after :')
      node.labels.push(token.value)
    }
    if (this.peek().type === 'punct' && this.peek().value === '{') node.props = this.parseMap()
    this.expectPunct(')')
    return node
  }

  parseMap() {
    this.expectPunct('{')
    const map = {}
    if (this.peek().type === 'punct' && this.peek().value === '}') {
      this.index += 1
      return map
    }
    while (true) {
      const keyToken = this.next()
      if (keyToken.type !== 'ident' && keyToken.type !== 'string') throw unsupportedCypher('map key expected')
      this.expectPunct(':')
      map[keyToken.value] = this.parseExpression()
      if (this.peek().type === 'punct' && this.peek().value === ',') {
        this.index += 1
        continue
      }
      break
    }
    this.expectPunct('}')
    return map
  }

  parseReturnItem() {
    const expression = this.parseExpression()
    let alias = ''
    if (this.acceptKeyword('AS')) {
      const token = this.next()
      if (token.type !== 'ident') throw unsupportedCypher('alias expected after AS')
      alias = token.value
    }
    return { expression, alias }
  }

  parseExpression() {
    return this.parseOr()
  }

  parseOr() {
    let left = this.parseAnd()
    while (this.acceptKeyword('OR')) left = { kind: 'binary', op: 'OR', left, right: this.parseAnd() }
    return left
  }

  parseAnd() {
    let left = this.parseNot()
    while (this.acceptKeyword('AND')) left = { kind: 'binary', op: 'AND', left, right: this.parseNot() }
    return left
  }

  parseNot() {
    if (this.acceptKeyword('NOT')) return { kind: 'unary', op: 'NOT', argument: this.parseNot() }
    return this.parseComparison()
  }

  parseComparison() {
    let left = this.parseAdditive()
    if (this.isKeyword('IS')) {
      this.index += 1
      const negate = this.acceptKeyword('NOT')
      if (!this.acceptKeyword('NULL')) throw unsupportedCypher('only IS NULL / IS NOT NULL are supported')
      return { kind: 'nullcheck', negate, argument: left }
    }
    // String predicates and membership. These sit at the same precedence as
    // `=` so `NOT x CONTAINS 'y'` negates the whole predicate.
    if (this.acceptKeyword('CONTAINS')) {
      return { kind: 'binary', op: 'CONTAINS', left, right: this.parseAdditive() }
    }
    if (this.acceptKeyword('STARTS')) {
      if (!this.acceptKeyword('WITH')) throw unsupportedCypher('STARTS must be followed by WITH')
      return { kind: 'binary', op: 'STARTS WITH', left, right: this.parseAdditive() }
    }
    if (this.acceptKeyword('ENDS')) {
      if (!this.acceptKeyword('WITH')) throw unsupportedCypher('ENDS must be followed by WITH')
      return { kind: 'binary', op: 'ENDS WITH', left, right: this.parseAdditive() }
    }
    if (this.acceptKeyword('IN')) {
      return { kind: 'binary', op: 'IN', left, right: this.parseAdditive() }
    }
    const token = this.peek()
    if (token.type === 'punct' && ['=', '<>', '!=', '<', '<=', '>', '>='].includes(token.value)) {
      this.index += 1
      const op = token.value === '!=' ? '<>' : token.value
      return { kind: 'binary', op, left, right: this.parseAdditive() }
    }
    // Operators that are real Cypher but outside this subset must name
    // themselves, so an agent can tell "I typed the wrong thing" from "Loom
    // does not implement this".
    if (token.type === 'punct' && token.value === '=~') {
      throw unsupportedCypher('operator "=~" (regular expressions are not supported)')
    }
    return left
  }

  parseAdditive() {
    let left = this.parsePrimary()
    while (true) {
      const token = this.peek()
      if (token.type === 'punct' && (token.value === '+' || token.value === '-')) {
        this.index += 1
        left = { kind: 'binary', op: token.value, left, right: this.parsePrimary() }
        continue
      }
      break
    }
    return left
  }

  parsePrimary() {
    const token = this.peek()
    if (token.type === 'number') {
      this.index += 1
      return { kind: 'literal', value: token.value }
    }
    if (token.type === 'string') {
      this.index += 1
      return { kind: 'literal', value: token.value }
    }
    if (token.type === 'keyword' && token.upper === 'TRUE') {
      this.index += 1
      return { kind: 'literal', value: true }
    }
    if (token.type === 'keyword' && token.upper === 'FALSE') {
      this.index += 1
      return { kind: 'literal', value: false }
    }
    if (token.type === 'keyword' && token.upper === 'NULL') {
      this.index += 1
      return { kind: 'literal', value: null }
    }
    if (token.type === 'punct' && token.value === '(') {
      this.index += 1
      const inner = this.parseExpression()
      this.expectPunct(')')
      return inner
    }
    if (token.type === 'punct' && token.value === '[') return this.parseList()
    if (token.type === 'ident' || token.type === 'keyword') {
      this.index += 1
      const name = token.value
      if (this.peek().type === 'punct' && this.peek().value === '(') {
        return { kind: 'call', name, args: this.parseArguments(), distinct: false }
      }
      let expression = { kind: 'variable', name }
      while (this.peek().type === 'punct' && this.peek().value === '.') {
        this.index += 1
        const property = this.next()
        if (property.type !== 'ident' && property.type !== 'keyword') throw unsupportedCypher('property name expected after .')
        expression = { kind: 'property', object: expression, name: property.value }
      }
      return expression
    }
    throw unsupportedCypher(`unexpected ${describeToken(token)}`)
  }

  parseArguments() {
    this.expectPunct('(')
    const args = []
    if (this.peek().type === 'punct' && this.peek().value === ')') {
      this.index += 1
      return args
    }
    if (this.peek().type === 'punct' && this.peek().value === '*') {
      this.index += 1
      args.push({ kind: 'star' })
      this.expectPunct(')')
      return args
    }
    do {
      args.push(this.parseExpression())
    } while (this.peek().type === 'punct' && this.peek().value === ',' && this.next())
    this.expectPunct(')')
    return args
  }

  parseList() {
    this.expectPunct('[')
    const items = []
    if (this.peek().type === 'punct' && this.peek().value === ']') {
      this.index += 1
      return { kind: 'list', items }
    }
    do {
      items.push(this.parseExpression())
    } while (this.peek().type === 'punct' && this.peek().value === ',' && this.next())
    this.expectPunct(']')
    return { kind: 'list', items }
  }
}

function describeToken(token) {
  if (token === undefined) return 'end of input'
  if (token.type === 'eof') return 'end of input'
  return `${token.type} ${JSON.stringify(token.value)}`
}

// ------------------------------------------------------------------ evaluation

/** Node/edge value shape returned in a row. */
function cypherNodeValue(node) {
  return {
    id: node.id,
    label: node.label,
    name: node.name,
    qname: node.qname,
    file: node.file,
    line: node.line,
    endLine: node.endLine,
    props: node.props,
  }
}

function cypherEdgeValue(edge) {
  return { id: edge.id, type: edge.type, from: edge.from, to: edge.to, line: edge.line, props: edge.props }
}

/** Read `x.key` from a node/edge value, a raw node, or a plain object. */
function cypherProperty(target, name) {
  if (target === null || target === undefined) return null
  if (typeof target !== 'object') return null
  if (Object.prototype.hasOwnProperty.call(target, name)) return target[name]
  if (target.props !== undefined && Object.prototype.hasOwnProperty.call(target.props, name)) return target.props[name]
  return null
}

function cypherLabelOf(value) {
  return value !== null && typeof value === 'object' && typeof value.label === 'string' ? [value.label] : []
}

function compareCypher(left, right) {
  if (left === right) return 0
  if (left === null || left === undefined) return -1
  if (right === null || right === undefined) return 1
  if (typeof left === 'number' && typeof right === 'number') return left - right
  return String(left) < String(right) ? -1 : String(left) > String(right) ? 1 : 0
}

function isAggregateName(name) {
  return ['COUNT', 'SUM', 'AVG', 'MIN', 'MAX', 'COLLECT'].includes(String(name).toUpperCase())
}

function evaluateCypher(expression, row) {
  switch (expression.kind) {
    case 'literal':
      return expression.value
    case 'list':
      return expression.items.map((item) => evaluateCypher(item, row))
    case 'variable':
      return row.bindings.has(expression.name) ? row.bindings.get(expression.name) : null
    case 'property':
      return cypherProperty(evaluateCypher(expression.object, row), expression.name)
    case 'unary':
      return expression.op === 'NOT' ? !evaluateCypher(expression.argument, row) : null
    case 'nullcheck': {
      const value = evaluateCypher(expression.argument, row)
      const isNull = value === null || value === undefined
      return expression.negate ? !isNull : isNull
    }
    case 'binary': {
      const left = evaluateCypher(expression.left, row)
      if (expression.op === 'AND') return Boolean(left) && Boolean(evaluateCypher(expression.right, row))
      if (expression.op === 'OR') return Boolean(left) || Boolean(evaluateCypher(expression.right, row))
      const right = evaluateCypher(expression.right, row)
      switch (expression.op) {
        case '=':
          return compareCypher(left, right) === 0
        case '<>':
          return compareCypher(left, right) !== 0
        case '<':
          return compareCypher(left, right) < 0
        case '<=':
          return compareCypher(left, right) <= 0
        case '>':
          return compareCypher(left, right) > 0
        case '>=':
          return compareCypher(left, right) >= 0
        case 'CONTAINS':
        case 'STARTS WITH':
        case 'ENDS WITH': {
          // Null-safe by definition: a missing operand is a false predicate,
          // never a null row (a WHERE row only survives on a truthy boolean).
          if (left === null || left === undefined || right === null || right === undefined) return false
          const haystack = String(left)
          const needle = String(right)
          if (expression.op === 'CONTAINS') return haystack.includes(needle)
          if (expression.op === 'STARTS WITH') return haystack.startsWith(needle)
          return haystack.endsWith(needle)
        }
        case 'IN': {
          if (left === null || left === undefined) return false
          if (right === null || right === undefined) return false
          if (!Array.isArray(right)) throw unsupportedCypher('operator "IN" expects a list on the right-hand side')
          return right.some((value) => value !== null && value !== undefined && compareCypher(left, value) === 0)
        }
        case '+':
          return typeof left === 'number' && typeof right === 'number' ? left + right : `${left ?? ''}${right ?? ''}`
        case '-':
          return Number(left) - Number(right)
        default:
          throw unsupportedCypher(`operator ${expression.op}`)
      }
    }
    case 'call': {
      const name = expression.name.toUpperCase()
      if (isAggregateName(name)) throw unsupportedCypher(`aggregate ${name}() outside RETURN`)
      const args = expression.args.map((argument) => evaluateCypher(argument, row))
      switch (name) {
        case 'LABELS':
          return cypherLabelOf(args[0])
        case 'TYPE':
          return args[0] !== null && typeof args[0] === 'object' ? args[0].type ?? null : null
        case 'ID':
          return args[0] !== null && typeof args[0] === 'object' ? args[0].id ?? null : null
        case 'KEYS':
          return args[0] !== null && typeof args[0] === 'object' ? Object.keys(args[0].props ?? {}) : []
        case 'PROPERTIES':
          return args[0] !== null && typeof args[0] === 'object' ? { ...(args[0].props ?? {}) } : {}
        case 'TOLOWER':
          return args[0] === null ? null : String(args[0]).toLowerCase()
        case 'TOUPPER':
          return args[0] === null ? null : String(args[0]).toUpperCase()
        case 'TRIM':
          return args[0] === null ? null : String(args[0]).trim()
        case 'SUBSTRING':
          return args[0] === null ? null : String(args[0]).slice(Number(args[1] ?? 0), args[2] === undefined ? undefined : Number(args[1]) + Number(args[2]))
        case 'REPLACE':
          return args[0] === null ? null : String(args[0]).split(String(args[1])).join(String(args[2]))
        case 'SIZE':
        case 'LENGTH':
          if (Array.isArray(args[0])) return args[0].length
          return args[0] === null ? 0 : String(args[0]).length
        case 'COALESCE':
          return args.find((value) => value !== null && value !== undefined) ?? null
        case 'ABS':
          return Math.abs(Number(args[0]))
        case 'ROUND':
          return Math.round(Number(args[0]))
        case 'FLOOR':
          return Math.floor(Number(args[0]))
        case 'CEIL':
          return Math.ceil(Number(args[0]))
        case 'TOSTRING':
          return args[0] === null ? null : String(args[0])
        case 'TOINTEGER':
          return args[0] === null ? null : Math.trunc(Number(args[0]))
        case 'TONUMBER':
        case 'TOFLOAT':
          return args[0] === null ? null : Number(args[0])
        default:
          throw unsupportedCypher(`function ${expression.name}()`)
      }
    }
    default:
      throw unsupportedCypher(`expression ${expression.kind}`)
  }
}

// --------------------------------------------------------------------- matching

/** All nodes, optionally restricted to a label set. */
function cypherCandidates(graph, labels) {
  if (labels.length === 0) return [...graph.nodes.values()]
  const wanted = new Set(labels.map((label) => label.toLowerCase()))
  return [...graph.nodes.values()].filter((node) => wanted.has(node.label.toLowerCase()))
}

/** Does a node satisfy a node pattern's properties? */
function nodeMatchesProps(node, props, row) {
  for (const [key, expression] of Object.entries(props)) {
    const expected = evaluateCypher(expression, row)
    const actual = cypherProperty(cypherNodeValue(node), key)
    if (compareCypher(actual, expected) !== 0) return false
  }
  return true
}

/** Bind (or check) a variable against a value in a row. */
function bindCypher(row, name, value) {
  if (name === '') return row
  if (row.bindings.has(name)) {
    const existing = row.bindings.get(name)
    const same = existing !== null && value !== null && typeof existing === 'object' && typeof value === 'object'
      ? existing.id === value.id
      : existing === value
    return same ? row : undefined
  }
  const bindings = new Map(row.bindings)
  bindings.set(name, value)
  return { bindings, cursor: value !== null && typeof value === 'object' && value.id !== undefined && value.name !== undefined ? value.id : row.cursor }
}

/**
 * Ceiling on intermediate rows.
 *
 * Everything below materialises complete row sets before LIMIT applies (that is
 * what LIMIT means in Cypher), so `MATCH (a),(b),(c)` on a 100-node graph builds
 * a million rows and OOMs the host. The budget turns that into a clear error.
 */
const MAX_CYPHER_ROWS = 200000

/** Throw once a row set has outgrown the budget. */
function guardCypherRows(rows) {
  if (rows.length > MAX_CYPHER_ROWS) {
    throw new Error(`query matches more than ${MAX_CYPHER_ROWS} rows before LIMIT; add a WHERE clause, narrow the pattern, or aggregate a smaller subset with count(*)`)
  }
  return rows
}

/** Expand one hop from every row. */
function expandHop(rows, hop, graph) {
  const output = []
  for (const row of rows) {
    const fromId = row.cursor
    const from = graph.getNode(fromId)
    if (from === undefined) continue
    // Breadth-first over the hop, so variable-length paths stay bounded.
    let frontier = [{ node: from, edges: [] }]
    for (let step = 0; step < hop.maxHops; step += 1) {
      const next = []
      for (const entry of frontier) {
        const types = hop.types.length > 0 ? hop.types : undefined
        const candidates = hop.direction === 'in'
          ? graph.incoming(entry.node.id, types)
          : hop.direction === 'both'
            ? [...graph.outgoing(entry.node.id, types), ...graph.incoming(entry.node.id, types)]
            : graph.outgoing(entry.node.id, types)
        const seenEdges = new Set()
        for (const edge of candidates) {
          if (seenEdges.has(edge.id)) continue
          seenEdges.add(edge.id)
          // The traversed endpoint depends on the edge, not on the arrow: `--`
          // must work in both directions from either end.
          const fromHere = edge.from === entry.node.id
          const otherId = hop.direction === 'out' ? edge.to : hop.direction === 'in' ? edge.from : fromHere ? edge.to : edge.from
          if (hop.direction === 'out' && !fromHere) continue
          if (hop.direction === 'in' && edge.to !== entry.node.id) continue
          const target = graph.getNode(otherId)
          if (target === undefined || target.id === entry.node.id) continue
          const trail = [...entry.edges, edge]
          // Every reachable node stays in the frontier: a path whose minimum
          // length is 2 must still be walked *through* the 1-hop node. Whether
          // the endpoint is emitted is decided below, by trail length.
          next.push({ node: target, edges: trail })
        }
      }
      for (const entry of next) {
        // `*2..2` means exactly two hops; shorter trails exist only to carry the
        // walk forward. `*1..2` (minHops 1) is unaffected.
        if (entry.edges.length < hop.minHops) continue
        const matched = nodeMatchesProps(entry.node, hop.node.props, row)
        if (!matched) continue
        const labelFilter = hop.node.labels.length === 0
          ? true
          : hop.node.labels.some((label) => label.toLowerCase() === entry.node.label.toLowerCase())
        if (!labelFilter) continue
        let bound = row
        // Variable-length hops bind the endpoint and the whole trail.
        if (hop.node.variable !== '') bound = bindCypher(bound, hop.node.variable, cypherNodeValue(entry.node))
        if (bound === undefined) continue
        if (hop.variable !== '') bound = bindCypher(bound, hop.variable, hop.maxHops > 1 ? entry.edges.map(cypherEdgeValue) : cypherEdgeValue(entry.edges[entry.edges.length - 1]))
        if (bound === undefined) continue
        output.push({ bindings: bound.bindings, cursor: entry.node.id })
        guardCypherRows(output)
      }
      frontier = next
    }
  }
  return output
}

/** Match one pattern against the graph. */
function matchPattern(graph, pattern) {
  const startCandidates = cypherCandidates(graph, pattern.start.labels).filter((node) => nodeMatchesProps(node, pattern.start.props, { bindings: new Map() }))
  let rows = []
  for (const node of startCandidates) {
    const row = bindCypher({ bindings: new Map(), cursor: node.id }, pattern.start.variable, cypherNodeValue(node))
    if (row !== undefined) rows.push(row)
  }
  for (const hop of pattern.hops) rows = expandHop(rows, hop, graph)
  return rows
}

/** Join two row sets on shared variable ids. */
function joinRows(leftRows, rightRows) {
  if (leftRows.length === 0 || rightRows.length === 0) return []
  const output = []
  for (const left of leftRows) {
    for (const right of rightRows) {
      let compatible = true
      for (const [name, value] of right.bindings) {
        if (!left.bindings.has(name)) continue
        const mine = left.bindings.get(name)
        if ((mine?.id ?? mine) !== (value?.id ?? value)) {
          compatible = false
          break
        }
      }
      if (!compatible) continue
      const bindings = new Map(left.bindings)
      for (const [name, value] of right.bindings) if (!bindings.has(name)) bindings.set(name, value)
      output.push({ bindings, cursor: left.cursor })
      guardCypherRows(output)
    }
  }
  return output
}

// ------------------------------------------------------------------- execution

/** Name of a returned column when no alias was given. */
function columnLabel(item) {
  if (item.alias !== '') return item.alias
  const expression = item.expression
  if (expression.kind === 'variable') return expression.name
  if (expression.kind === 'property') {
    const base = expression.object.kind === 'variable' ? expression.object.name : 'value'
    return `${base}.${expression.name}`
  }
  if (expression.kind === 'call') return `${expression.name.toLowerCase()}(${expression.args.length === 0 ? '*' : '…'})`
  return 'expr'
}

/** Project grouped rows for an aggregate return item. */
function projectAggregate(item, rows) {
  const expression = item.expression
  const name = expression.name.toUpperCase()
  const valueArgs = expression.args.filter((argument) => argument.kind !== 'star')
  const values = valueArgs.map((argument) => rows.map((row) => evaluateCypher(argument, row))).flat()
  switch (name) {
    case 'COUNT':
      return expression.args[0]?.kind === 'star' ? rows.length : values.filter((value) => value !== null).length
    case 'SUM':
      return values.reduce((total, value) => total + (Number(value) || 0), 0)
    case 'AVG':
      return values.length === 0 ? 0 : values.reduce((total, value) => total + (Number(value) || 0), 0) / values.length
    case 'MIN':
      return values.length === 0 ? null : values.reduce((best, value) => (best === null || compareCypher(value, best) < 0 ? value : best), null)
    case 'MAX':
      return values.length === 0 ? null : values.reduce((best, value) => (best === null || compareCypher(value, best) > 0 ? value : best), null)
    case 'COLLECT':
      return values.filter((value) => value !== null)
    default:
      throw unsupportedCypher(`aggregate ${name}()`)
  }
}

/**
 * Run a read-only Cypher query.
 * @returns {{ columns: string[], rows: object[], rowCount: number, truncated: boolean, took: number }}
 */
function runCypher(graph, text, options = {}) {
  const startedAt = nowMs()
  const limit = clampInt(options.limit, 1, 5000, 500)
  if (text === undefined || text === null || String(text).trim() === '') throw unsupportedCypher('empty query')
  const query = new CypherParser(cypherTokenize(text)).parse()

  let rows = [{ bindings: new Map(), cursor: '' }]
  for (const pattern of query.patterns) rows = joinRows(rows, matchPattern(graph, pattern))
  if (query.where !== undefined) rows = rows.filter((row) => Boolean(evaluateCypher(query.where, row)))

  const columns = query.returns.map(columnLabel)
  const aggregates = query.returns.some((item) => item.expression.kind === 'call' && isAggregateName(item.expression.name))
  let projected = []

  if (!aggregates) {
    projected = rows.map((row, index) => {
      const record = { __row: row, __index: index }
      query.returns.forEach((item, column) => {
        record[columns[column]] = evaluateCypher(item.expression, row)
      })
      return record
    })
  } else {
    // Group by the non-aggregate items; aggregate items fold each group.
    const keyItems = query.returns.filter((item) => !(item.expression.kind === 'call' && isAggregateName(item.expression.name)))
    const groups = new Map()
    for (const row of rows) {
      const key = keyItems.map((item) => JSON.stringify(evaluateCypher(item.expression, row))).join('\u0000')
      const bucket = groups.get(key)
      if (bucket === undefined) groups.set(key, { rows: [row], first: row })
      else bucket.rows.push(row)
    }
    if (groups.size === 0) groups.set('', { rows: [], first: rows[0] ?? { bindings: new Map(), cursor: '' } })
    projected = [...groups.values()].map((group, index) => {
      const record = { __row: group.first, __index: index }
      query.returns.forEach((item, column) => {
        const isAggregate = item.expression.kind === 'call' && isAggregateName(item.expression.name)
        record[columns[column]] = isAggregate ? projectAggregate(item, group.rows) : evaluateCypher(item.expression, group.first)
      })
      return record
    })
  }

  if (query.distinct) {
    const seen = new Set()
    projected = projected.filter((record) => {
      const key = columns.map((column) => JSON.stringify(record[column])).join('\u0000')
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  }

  if (query.orderBy.length > 0) {
    // ORDER BY may name a returned alias (`ORDER BY reach`) or an expression
    // over bound variables; both appear in real queries.
    const orderValue = (record, expression) => {
      if (expression.kind === 'variable' && Object.prototype.hasOwnProperty.call(record, expression.name)) {
        return record[expression.name]
      }
      return evaluateCypher(expression, record.__row)
    }
    projected.sort((left, right) => {
      for (const order of query.orderBy) {
        const delta = compareCypher(orderValue(left, order.expression), orderValue(right, order.expression))
        if (delta !== 0) return order.direction === 'desc' ? -delta : delta
      }
      return 0
    })
  }

  const truncated = projected.length > (query.limit > 0 ? query.limit : limit)
  const skipped = query.skip > 0 ? projected.slice(query.skip) : projected
  const effectiveLimit = query.limit > 0 ? query.limit : limit
  const page = skipped.slice(0, effectiveLimit).map((record) => {
    const out = {}
    for (const column of columns) out[column] = record[column]
    return out
  })
  return { columns, rows: page, rowCount: page.length, matched: projected.length, truncated, took: nowMs() - startedAt }
}
