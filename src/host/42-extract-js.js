// Loom host half — JavaScript / TypeScript extraction.
//
// The reference product uses tree-sitter. Loom's first extractor is a masked
// scanner instead: it blanks comments and string literals while preserving
// byte offsets and newlines, then reads declarations, imports and call sites
// off the masked text. That is intentionally approximate — it never throws on
// malformed input, costs one pass, and the exact call graph is refined by the
// resolver. Known limits (recorded in README): regex literals can confuse the
// masker, and JSX text is treated as plain code.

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

/**
 * Blank comments (keep strings). Offsets and newlines are preserved so every
 * index computed here maps back to a real source position.
 */
function maskJsComments(text) {
  const out = text.split('')
  let index = 0
  let state = 'code'
  while (index < text.length) {
    const char = text[index]
    const next = text[index + 1]
    if (state === 'code') {
      if (char === '/' && next === '/') {
        state = 'line-comment'
        out[index] = ' '
        out[index + 1] = ' '
        index += 2
        continue
      }
      if (char === '/' && next === '*') {
        state = 'block-comment'
        out[index] = ' '
        out[index + 1] = ' '
        index += 2
        continue
      }
      if (char === '"' || char === "'" || char === '`') {
        state = char
        out[index] = char
        index += 1
        continue
      }
      index += 1
      continue
    }
    if (state === 'line-comment') {
      if (char === '\n') {
        state = 'code'
        index += 1
        continue
      }
      out[index] = ' '
      index += 1
      continue
    }
    if (state === 'block-comment') {
      if (char === '*' && next === '/') {
        out[index] = ' '
        out[index + 1] = ' '
        state = 'code'
        index += 2
        continue
      }
      if (char !== '\n') out[index] = ' '
      index += 1
      continue
    }
    // Inside a string literal (state is the quote character).
    if (char === '\\') {
      index += 2
      continue
    }
    if (char === state) {
      state = 'code'
      index += 1
      continue
    }
    if (char === '\n' && state !== '`') {
      // Unterminated single-quoted string: recover at the line end.
      state = 'code'
      index += 1
      continue
    }
    index += 1
  }
  return out.join('')
}

/** Blank comments and string bodies (quotes kept) for call/declaration scanning. */
function maskJsBody(noComments) {
  const out = noComments.split('')
  let index = 0
  let quote = ''
  while (index < noComments.length) {
    const char = noComments[index]
    if (quote === '') {
      if (char === '"' || char === "'" || char === '`') {
        quote = char
        index += 1
        continue
      }
      index += 1
      continue
    }
    if (char === '\\') {
      if (noComments[index + 1] !== '\n') out[index + 1] = ' '
      index += 2
      continue
    }
    if (char === quote) {
      quote = ''
      index += 1
      continue
    }
    if (char !== '\n') out[index] = ' '
    index += 1
  }
  return out.join('')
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

/** Line of the matching closing brace, or the declaration line when unknown. */
function braceEndLine(body, fromIndex, lineAt) {
  const open = body.indexOf('{', fromIndex)
  if (open === -1) return lineAt(fromIndex)
  const between = body.slice(fromIndex, open)
  if (between.includes(';') || between.length > 400) return lineAt(fromIndex)
  let depth = 0
  for (let index = open; index < body.length; index += 1) {
    const char = body[index]
    if (char === '{') depth += 1
    else if (char === '}') {
      depth -= 1
      if (depth === 0) return lineAt(index)
    }
  }
  return lineAt(fromIndex)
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
  const noComments = maskJsComments(text)
  const body = maskJsBody(noComments)
  const lineAt = lineIndexer(text)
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

  // --- classes, interfaces, enums, type aliases -----------------------------------
  for (const match of body.matchAll(/\bclass\s+([A-Za-z_$][\w$]*)/g)) {
    pushSymbol({
      name: match[1],
      kind: 'Class',
      line: lineAt(match.index),
      endLine: braceEndLine(body, match.index + match[0].length, lineAt),
      scope: [],
      signature: signatureAt(text, match.index),
      exported: isExported(noComments, match.index),
    })
  }
  for (const match of body.matchAll(/\b(?:interface|enum)\s+([A-Za-z_$][\w$]*)/g)) {
    const kind = match[0].startsWith('interface') ? 'Interface' : 'Enum'
    pushSymbol({
      name: match[1],
      kind,
      line: lineAt(match.index),
      endLine: braceEndLine(body, match.index + match[0].length, lineAt),
      scope: [],
      signature: signatureAt(text, match.index),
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
      signature: signatureAt(text, match.index),
      exported: isExported(noComments, match.index),
    })
  }

  // --- functions and function-valued constants ------------------------------------
  for (const match of body.matchAll(/\bfunction\s*\*?\s*([A-Za-z_$][\w$]*)\s*\(/g)) {
    pushSymbol({
      name: match[1],
      kind: 'Function',
      line: lineAt(match.index),
      endLine: braceEndLine(body, match.index + match[0].length, lineAt),
      scope: [],
      signature: signatureAt(text, match.index),
      exported: isExported(noComments, match.index),
    })
  }
  for (const match of body.matchAll(/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=\n]{0,80})?=\s*(?:async\s*)?(?:function\b|\([^)\n]*\)\s*(?::[^=\n]{0,40})?=>|([A-Za-z_$][\w$]*)\s*=>)/g)) {
    pushSymbol({
      name: match[1],
      kind: 'Function',
      line: lineAt(match.index),
      endLine: braceEndLine(body, match.index + match[0].length, lineAt),
      scope: [],
      signature: signatureAt(text, match.index),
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
          endLine: braceEndLine(body, lineOffset + trimmed.length, lineAt),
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

  return { language: 'javascript', file, symbols, imports, calls, relations }
}
