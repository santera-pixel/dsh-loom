// Loom host half, JavaScript / TypeScript extraction.
//
// The reference product uses tree-sitter. Loom's first extractor is a masked
// scanner instead: it blanks comments, regex literals, string bodies and
// template text while preserving byte offsets and newlines, then reads
// declarations, imports and call sites off the masked text. A `${…}`
// interpolation stays live code, so a call written inside one is still a call
// site. That is intentionally approximate, it never throws on malformed input,
// reports each recovery in `warnings`, costs one pass, and the exact call graph
// is refined by the resolver. Remaining limit: JSX text is treated as plain code.

/** Words that look like calls but are statements or declarations. */
const JS_NON_CALLS = new Set([
  'if', 'for', 'while', 'switch', 'catch', 'function', 'return', 'typeof', 'instanceof',
  'do', 'else', 'try', 'finally', 'throw', 'new', 'delete', 'void', 'await', 'yield',
  'in', 'of', 'case', 'default', 'super', 'this', 'import', 'export', 'class', 'extends',
  'with', 'let', 'const', 'var', 'async', 'static', 'get', 'set',
])

/** Modifiers that may precede a class member name. */
const JS_MEMBER_MODIFIERS = new Set([
  'public', 'private', 'protected', 'static', 'readonly', 'abstract', 'async', 'get', 'set', 'override', 'declare', 'accessor',
])

/** Characters after which a `/` opens a regex literal instead of dividing. */
const JS_REGEX_PRECEDERS = new Set([
  '(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '+', '-', '*', '%', '<', '>', '~', '^',
])

/** Keywords after which a `/` opens a regex literal. */
const JS_REGEX_KEYWORDS = new Set([
  'return', 'typeof', 'case', 'in', 'of', 'new', 'delete', 'void', 'throw', 'else', 'do',
  'instanceof', 'yield', 'await',
])

/** Masker warnings kept per file; the tail collapses into one counted line. */
const JS_MAX_WARNINGS = 20

/** One identifier character. Stateless, so it costs no allocation per call. */
const JS_WORD_CHAR = /[A-Za-z0-9_$]/

/**
 * Mask comments, regex literals, string bodies and template literal text.
 *
 * Two copies come out, the same length as the input and keeping every newline,
 * so an index into either still maps back to a real source offset:
 *
 *   code, comments and regex literals blanked, string bodies kept (the import
 *          scan needs the specifier text);
 *   body, the same, plus string bodies and template text blanked, except that
 *          a `${…}` interpolation stays live code. A call written inside a
 *          template expression is still a call site; only the literal text of
 *          the template is hidden.
 *
 * The scanner keeps a stack of frames, root code, template text, interpolation
 *, instead of one flat state, so a template nested inside another template's
 * interpolation works and braces are counted for the frame that owns them.
 *
 * A slash opens a regex only where an expression may begin: at the start, after
 * an operator or an opening bracket, or after a keyword such as `return`. A
 * literal that would have to cross a newline was division, so the slash is left
 * alone; `//` and `/*` are comments first, never a regex. A slash touching `<`
 * is a JSX closing tag rather than a regex (`a < /re/` still needs its space).
 *
 * Every recovery is reported in `warnings`, unterminated template, block
 * comment, or string, and no input makes this throw.
 */
function maskJsText(text, lineAt) {
  const code = text.split('')
  const body = text.split('')
  const warnings = []
  let suppressed = 0
  const warn = (message) => {
    if (warnings.length < JS_MAX_WARNINGS) warnings.push(message)
    else suppressed += 1
  }
  const blankRange = (from, to) => {
    for (let cursor = from; cursor < to && cursor < text.length; cursor += 1) {
      if (text[cursor] === '\n') continue
      code[cursor] = ' '
      body[cursor] = ' '
    }
  }
  /** End offset (exclusive) of the regex literal at `start`, or -1 for division. */
  const regexEnd = (start) => {
    let cursor = start + 1
    let inClass = false
    while (cursor < text.length) {
      const char = text[cursor]
      if (char === '\\') {
        cursor += 2
        continue
      }
      if (char === '\n') return -1
      if (inClass) {
        if (char === ']') inClass = false
        cursor += 1
        continue
      }
      if (char === '[') {
        inClass = true
        cursor += 1
        continue
      }
      if (char === '/') {
        cursor += 1
        while (cursor < text.length && JS_WORD_CHAR.test(text[cursor])) cursor += 1
        return cursor
      }
      cursor += 1
    }
    return -1
  }

  const stack = [{ kind: 'root' }]
  let index = 0
  let lastChar = ''
  let word = ''
  let wordAfterDot = false

  while (index < text.length) {
    const frame = stack[stack.length - 1]
    const char = text[index]
    const next = text[index + 1]

    // --- template literal text: blank it, keep `${` and the closing tick --------
    if (frame.kind === 'template') {
      if (char === '\\') {
        body[index] = ' '
        if (next !== undefined && next !== '\n') body[index + 1] = ' '
        index += 2
        continue
      }
      if (char === '`') {
        stack.pop()
        lastChar = '`'
        word = ''
        wordAfterDot = false
        index += 1
        continue
      }
      if (char === '$' && next === '{') {
        stack.push({ kind: 'interp', depth: 0 })
        lastChar = '{'
        word = ''
        wordAfterDot = false
        index += 2
        continue
      }
      if (char !== '\n') body[index] = ' '
      index += 1
      continue
    }

    // --- comments ---------------------------------------------------------------
    if (char === '/' && next === '/') {
      blankRange(index, index + 2)
      index += 2
      while (index < text.length && text[index] !== '\n') {
        code[index] = ' '
        body[index] = ' '
        index += 1
      }
      continue
    }
    if (char === '/' && next === '*') {
      const start = index
      blankRange(index, index + 2)
      index += 2
      let closed = false
      while (index < text.length) {
        if (text[index] === '*' && text[index + 1] === '/') {
          blankRange(index, index + 2)
          index += 2
          closed = true
          break
        }
        if (text[index] !== '\n') {
          code[index] = ' '
          body[index] = ' '
        }
        index += 1
      }
      if (!closed) warn(`unterminated block comment at line ${lineAt(start)}`)
      continue
    }

    // --- regex literal ----------------------------------------------------------
    if (char === '/') {
      const jsxTag = index > 0 && text[index - 1] === '<'
      const opensExpression = lastChar === ''
        || JS_REGEX_PRECEDERS.has(lastChar)
        || (!wordAfterDot && JS_REGEX_KEYWORDS.has(word))
      if (!jsxTag && opensExpression) {
        const end = regexEnd(index)
        if (end !== -1) {
          blankRange(index, end)
          index = end
          lastChar = '/'
          word = ''
          wordAfterDot = false
          continue
        }
      }
    }

    // --- string literal ---------------------------------------------------------
    if (char === '"' || char === "'") {
      const start = index
      const quote = char
      index += 1
      let closed = false
      while (index < text.length) {
        const inner = text[index]
        if (inner === '\\') {
          if (text[index + 1] !== undefined && text[index + 1] !== '\n') body[index + 1] = ' '
          index += 2
          continue
        }
        if (inner === quote) {
          index += 1
          closed = true
          break
        }
        // Unterminated quote: recover at the line end so one bad line cannot
        // swallow the rest of the file.
        if (inner === '\n') break
        body[index] = ' '
        index += 1
      }
      if (!closed) warn(`unterminated string literal starting at line ${lineAt(start)}`)
      lastChar = quote
      word = ''
      wordAfterDot = false
      continue
    }

    // --- template literal -------------------------------------------------------
    if (char === '`') {
      stack.push({ kind: 'template', line: lineAt(index) })
      index += 1
      lastChar = '`'
      word = ''
      wordAfterDot = false
      continue
    }

    // --- braces: an interpolation owns its own nesting depth --------------------
    if (char === '{') {
      if (frame.kind === 'interp') frame.depth += 1
      lastChar = '{'
      word = ''
      wordAfterDot = false
      index += 1
      continue
    }
    if (char === '}') {
      if (frame.kind === 'interp') {
        if (frame.depth === 0) {
          stack.pop()
          index += 1
          lastChar = '}'
          word = ''
          wordAfterDot = false
          continue
        }
        frame.depth -= 1
      }
      lastChar = '}'
      word = ''
      wordAfterDot = false
      index += 1
      continue
    }

    // --- identifiers and numbers ------------------------------------------------
    if (JS_WORD_CHAR.test(char)) {
      if (word === '') wordAfterDot = lastChar === '.'
      word += char
      lastChar = char
      index += 1
      continue
    }

    // --- other punctuation ------------------------------------------------------
    if (char !== ' ' && char !== '\t' && char !== '\r' && char !== '\n') {
      lastChar = char
      word = ''
      wordAfterDot = false
    }
    index += 1
  }

  for (const frame of stack) {
    if (frame.kind === 'template') warn(`unterminated template literal starting at line ${frame.line}`)
  }
  if (suppressed > 0) warnings.push(`${suppressed} additional masker warnings suppressed`)
  return { code: code.join(''), body: body.join(''), warnings }
}

/** Binary-search line number (1-based) for a byte offset. */
function lineIndexer(text) {
  const starts = [0]
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === '\n') starts.push(index + 1)
  }
  return (offset) => {
    let low = 0
    let high = starts.length - 1
    while (low < high) {
      const middle = (low + high + 1) >> 1
      if (starts[middle] <= offset) low = middle
      else high = middle - 1
    }
    return low + 1
  }
}

/**
 * Pair every `{` with its `}` in one pass.
 *
 * Scanning forward from each declaration is O(declarations x file): a generated
 * file of 50k unterminated `class A{` lines never finds a closer, so every one
 * of them walked to EOF. One stack pass answers every lookup in O(1), and an
 * unterminated brace simply has no entry.
 */
function braceMatcher(body) {
  const pairs = new Map()
  const stack = []
  for (let index = 0; index < body.length; index += 1) {
    const char = body[index]
    if (char === '{') stack.push(index)
    else if (char === '}' && stack.length > 0) pairs.set(stack.pop(), index)
  }
  return pairs
}

/** Line of the matching closing brace, or the declaration line when unknown. */
function braceEndLine(body, fromIndex, lineAt, pairs) {
  const open = body.indexOf('{', fromIndex)
  if (open === -1) return lineAt(fromIndex)
  const between = body.slice(fromIndex, open)
  if (between.includes(';') || between.length > 400) return lineAt(fromIndex)
  const close = pairs === undefined ? undefined : pairs.get(open)
  if (close === undefined) return lineAt(fromIndex)
  return lineAt(close)
}

/** Was this declaration preceded by `export` on the same statement? */
function isExported(text, index) {
  const windowStart = Math.max(0, index - 120)
  const before = text.slice(windowStart, index)
  return /\bexport\s+(?:default\s+)?$/.test(before) || /\bexport\s*\{[^}]*$/.test(before)
}

/** Signature text for display: the declaration line, trimmed. */
function signatureAt(text, index) {
  const lineStart = text.lastIndexOf('\n', index) + 1
  const lineEnd = text.indexOf('\n', index)
  return trimText(text.slice(lineStart, lineEnd === -1 ? undefined : lineEnd).trim(), 160)
}

/** Extract symbols, imports and call sites from JS/TS source. */
function extractJavaScript(text, file) {
  // The masker is ours, but an extractor must never abort an index run: a
  // throw on hostile input degrades to "no mask" plus a warning, not an error.
  const source = typeof text === 'string' ? text : ''
  const lineAt = lineIndexer(source)
  let masked
  try {
    masked = maskJsText(source, lineAt)
  } catch (error) {
    masked = { code: source, body: source, warnings: [`masker failed: ${errorText(error)}`] }
  }
  const noComments = masked.code
  const body = masked.body
  const symbols = []
  const seen = new Set()
  const imports = []
  const importSeen = new Set()
  const calls = []
  const callSeen = new Set()

  const pushSymbol = (symbol) => {
    const key = `${symbol.kind}\u0000${symbol.name}\u0000${symbol.line}`
    if (seen.has(key)) return
    seen.add(key)
    symbols.push(symbol)
  }

  // One brace pass for the whole file; every declaration looks its end up here.
  const bracePairs = braceMatcher(body)

  // --- classes, interfaces, enums, type aliases -----------------------------------
  for (const match of body.matchAll(/\bclass\s+([A-Za-z_$][\w$]*)/g)) {
    pushSymbol({
      name: match[1],
      kind: 'Class',
      line: lineAt(match.index),
      endLine: braceEndLine(body, match.index + match[0].length, lineAt, bracePairs),
      scope: [],
      signature: signatureAt(source, match.index),
      exported: isExported(noComments, match.index),
    })
  }
  for (const match of body.matchAll(/\b(?:interface|enum)\s+([A-Za-z_$][\w$]*)/g)) {
    const kind = match[0].startsWith('interface') ? 'Interface' : 'Enum'
    pushSymbol({
      name: match[1],
      kind,
      line: lineAt(match.index),
      endLine: braceEndLine(body, match.index + match[0].length, lineAt, bracePairs),
      scope: [],
      signature: signatureAt(source, match.index),
      exported: isExported(noComments, match.index),
    })
  }
  for (const match of body.matchAll(/\btype\s+([A-Za-z_$][\w$]*)\s*=/g)) {
    pushSymbol({
      name: match[1],
      kind: 'Type',
      line: lineAt(match.index),
      endLine: lineAt(match.index),
      scope: [],
      signature: signatureAt(source, match.index),
      exported: isExported(noComments, match.index),
    })
  }

  // --- functions and function-valued constants ------------------------------------
  for (const match of body.matchAll(/\bfunction\s*\*?\s*([A-Za-z_$][\w$]*)\s*\(/g)) {
    pushSymbol({
      name: match[1],
      kind: 'Function',
      line: lineAt(match.index),
      endLine: braceEndLine(body, match.index + match[0].length, lineAt, bracePairs),
      scope: [],
      signature: signatureAt(source, match.index),
      exported: isExported(noComments, match.index),
    })
  }
  for (const match of body.matchAll(/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=\n]{0,80})?=\s*(?:async\s*)?(?:function\b|\([^)\n]*\)\s*(?::[^=\n]{0,40})?=>|([A-Za-z_$][\w$]*)\s*=>)/g)) {
    pushSymbol({
      name: match[1],
      kind: 'Function',
      line: lineAt(match.index),
      endLine: braceEndLine(body, match.index + match[0].length, lineAt, bracePairs),
      scope: [],
      signature: signatureAt(source, match.index),
      exported: isExported(noComments, match.index),
      props: { form: 'expression' },
    })
  }

  // --- class members ---------------------------------------------------------------
  const classRanges = symbols
    .filter((symbol) => symbol.kind === 'Class')
    .map((symbol) => ({ name: symbol.name, startLine: symbol.line, endLine: symbol.endLine }))
  if (classRanges.length > 0) {
    const lines = body.split('\n')
    const lineOffsets = [0]
    for (let index = 0; index < lines.length - 1; index += 1) {
      lineOffsets.push(lineOffsets[index] + lines[index].length + 1)
    }
    for (const range of classRanges) {
      for (let line = range.startLine + 1; line < range.endLine && line <= lines.length; line += 1) {
        const raw = lines[line - 1]
        const trimmed = raw.trim()
        if (trimmed === '' || trimmed.startsWith('*') || trimmed.startsWith('//')) continue
        const match = /^((?:[A-Za-z_$][\w$]*\s+)*)([A-Za-z_$][\w$]*)\s*(?:<[^>]{0,80}>)?\s*\(/.exec(trimmed)
        if (match === null) continue
        const modifiers = match[1].trim().split(/\s+/).filter(Boolean)
        if (modifiers.some((word) => !JS_MEMBER_MODIFIERS.has(word))) continue
        const name = match[2]
        if (name !== 'constructor' && JS_NON_CALLS.has(name)) continue
        const indent = raw.length - raw.trimStart().length
        const lineOffset = lineOffsets[line - 1] + (raw.length - trimmed.length)
        pushSymbol({
          name,
          kind: 'Method',
          line,
          endLine: braceEndLine(body, lineOffset + trimmed.length, lineAt, bracePairs),
          scope: [range.name],
          signature: trimText(trimmed, 160),
          exported: false,
          props: { modifiers, indent, isConstructor: name === 'constructor' },
        })
      }
    }
  }

  // --- imports ---------------------------------------------------------------------
  const recordImport = (specifierIndex, length, kind, line) => {
    const specifier = noComments.slice(specifierIndex, specifierIndex + length)
    const key = `${kind}\u0000${specifier}`
    if (importSeen.has(key)) return
    importSeen.add(key)
    imports.push({ specifier, line, kind })
  }
  for (const match of noComments.matchAll(/\b(?:import|export)\s+(?:[^'";]*?\s+from\s+)?(['"])([^'"\n]+)\1/g)) {
    const specifier = match[2]
    recordImport(match.index + match[0].lastIndexOf(specifier), specifier.length, 'import', lineAt(match.index))
  }
  for (const match of noComments.matchAll(/\brequire\s*\(\s*(['"])([^'"\n]+)\1\s*\)/g)) {
    const specifier = match[2]
    recordImport(match.index + match[0].lastIndexOf(specifier), specifier.length, 'require', lineAt(match.index))
  }
  for (const match of noComments.matchAll(/\bimport\s*\(\s*(['"])([^'"\n]+)\1\s*\)/g)) {
    const specifier = match[2]
    recordImport(match.index + match[0].lastIndexOf(specifier), specifier.length, 'dynamic', lineAt(match.index))
  }

  // --- call sites ------------------------------------------------------------------
  // A declaration's own name is not a call site, but a call sitting on the same
  // line as a declaration is (one-line functions and inline arrows are common).
  const declaredNames = new Map()
  for (const symbol of symbols) {
    const names = declaredNames.get(symbol.line) ?? new Set()
    names.add(symbol.name)
    declaredNames.set(symbol.line, names)
  }
  for (const match of body.matchAll(/\b([A-Za-z_$][\w$]*)\s*\(/g)) {
    const name = match[1]
    if (JS_NON_CALLS.has(name)) continue
    const line = lineAt(match.index)
    if (declaredNames.get(line)?.has(name) === true) continue
    const prefix = body.slice(Math.max(0, match.index - 60), match.index)
    const isDeclaration = /\bfunction\s*\*?\s*$/.test(prefix) || /\bclass\s+$/.test(prefix) || /\bnew\s*$/.test(prefix)
    // A method declared inside a class that fits on one line: `class K { m() { … } }`.
    const inlineMember = /\b(?:class|interface|enum)\b[^{}]*\{[^{}]*$/.test(prefix)
    if (inlineMember) continue
    const kind = /\bnew\s*$/.test(prefix) ? 'construct' : 'call'
    if (isDeclaration && kind === 'call') continue
    const key = `${kind}\u0000${name}\u0000${line}`
    if (callSeen.has(key)) continue
    callSeen.add(key)
    calls.push({ name, line, kind })
  }

  // --- relations: heritage and JSX usage ------------------------------------------
  //
  // A relation is `{type, target, line}`: the resolver owns the source (the
  // innermost symbol containing the line), so the extractor never has to know
  // the enclosing scope. Types must exist in EDGE_TYPES or the resolver drops
  // them, which is the check that keeps a typo from silently creating a new
  // edge kind.
  const relations = []
  for (const match of body.matchAll(/\bclass\s+([A-Za-z_$][\w$]*)\s+extends\s+([A-Za-z_$][\w$.]*)/g)) {
    relations.push({ type: 'INHERITS', target: match[2], line: lineAt(match.index) })
  }
  for (const match of body.matchAll(/\bclass\s+([A-Za-z_$][\w$]*)[^{]*?\bimplements\s+([A-Za-z_$][\w$.,\s]*)/g)) {
    for (const part of match[2].split(',')) {
      const name = part.trim()
      if (/^[A-Za-z_$][\w$.]*$/.test(name)) relations.push({ type: 'IMPLEMENTS', target: name, line: lineAt(match.index) })
    }
  }
  for (const match of body.matchAll(/\binterface\s+([A-Za-z_$][\w$]*)\s+extends\s+([A-Za-z_$][\w$.,\s]*)/g)) {
    for (const part of match[2].split(',')) {
      const name = part.trim()
      if (/^[A-Za-z_$][\w$.]*$/.test(name)) relations.push({ type: 'INHERITS', target: name, line: lineAt(match.index) })
    }
  }
  // `<Widget …>` in the body means the file uses Widget; lowercase tags are
  // HTML intrinsics and carry no graph meaning.
  for (const match of body.matchAll(/<([A-Z][\w$]*)(?=[\s/>])/g)) {
    relations.push({ type: 'USAGE', target: match[1], line: lineAt(match.index) })
  }

  return { language: 'javascript', file, symbols, imports, calls, relations, warnings: masked.warnings }
}
