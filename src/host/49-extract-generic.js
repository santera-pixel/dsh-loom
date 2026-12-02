// Loom host half, generic extractors for the brace/indent languages.
//
// Nine languages, one engine. A profile supplies the patterns that actually
// differ (class keywords, function keywords, block style, import syntax); the
// engine supplies comment masking, block ends, scope chains, call sites and
// relations. Keeping one engine means every extractor honours the same
// contract in `docs/CONTRACTS.md` and a bug fixed once is fixed everywhere.

/** Keywords that look like calls but are control flow, not call sites. */
const GENERIC_NON_CALLS = new Set([
  'if', 'for', 'while', 'switch', 'catch', 'return', 'function', 'func', 'fn', 'def', 'class', 'struct',
  'enum', 'interface', 'trait', 'impl', 'new', 'super', 'this', 'self', 'typeof', 'sizeof', 'case',
  'when', 'unless', 'elif', 'elseif', 'while', 'do', 'try', 'except', 'raise', 'throw', 'await',
  'delete', 'in', 'of', 'match', 'select', 'go', 'defer', 'guard', 'where', 'using', 'lock', 'with',
  'import', 'include', 'package', 'namespace', 'public', 'private', 'protected', 'internal', 'override',
])

/**
 * Mask `//` and `/* … *\/` comments while preserving byte offsets and newlines.
 *
 * Runs are copied with `slice` and joined once. Appending one character at a
 * time built a rope that V8 had to flatten repeatedly: a 4 MB file spent 170 ms
 * in the masker alone, and the cost grew faster than the input.
 */
function maskSlashComments(text) {
  const parts = []
  let index = 0
  let runStart = 0
  while (index < text.length) {
    const char = text[index]
    const next = text[index + 1]
    if (char === '/' && next === '/') {
      parts.push(text.slice(runStart, index))
      const end = text.indexOf('\n', index)
      const stop = end === -1 ? text.length : end
      parts.push(' '.repeat(stop - index))
      index = stop
      runStart = stop
      continue
    }
    if (char === '/' && next === '*') {
      parts.push(text.slice(runStart, index))
      const end = text.indexOf('*/', index + 2)
      const stop = end === -1 ? text.length : end + 2
      parts.push(text.slice(index, stop).replace(/[^\n]/g, ' '))
      index = stop
      runStart = stop
      continue
    }
    index += 1
  }
  parts.push(text.slice(runStart))
  return parts.join('')
}

/** Mask `#` line comments (python, ruby, shell); keeps offsets. */
function maskHashComments(text) {
  const parts = []
  let index = 0
  let runStart = 0
  let inString = ''
  while (index < text.length) {
    const char = text[index]
    if (inString !== '') {
      if (char === '\\' && index + 1 < text.length) {
        index += 2
        continue
      }
      if (char === inString) inString = ''
      index += 1
      continue
    }
    if (char === '"' || char === "'") {
      inString = char
      index += 1
      continue
    }
    if (char === '#') {
      parts.push(text.slice(runStart, index))
      const end = text.indexOf('\n', index)
      const stop = end === -1 ? text.length : end
      parts.push(' '.repeat(stop - index))
      index = stop
      runStart = stop
      continue
    }
    index += 1
  }
  parts.push(text.slice(runStart))
  return parts.join('')
}

/** Index -> 1-based line number, using the masked body (same offsets as text). */
function genericLineAt(text) {
  const starts = [0]
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === '\n') starts.push(index + 1)
  }
  const lineAt = (offset) => {
    let low = 0
    let high = starts.length - 1
    while (low < high) {
      const mid = (low + high + 1) >> 1
      if (starts[mid] <= offset) low = mid
      else high = mid - 1
    }
    return low + 1
  }
  // Callers that re-scan a window of lines need the line -> offset direction.
  lineAt.starts = starts
  return lineAt
}

/**
 * Does this line end with an unfinished signature?
 *
 * `int foo(` / `int foo(int a,` are both wrapped declarations, while a complete
 * one-line signature closes its parenthesis. The check is deliberately cheap:
 * only the last non-space character and the paren depth of the line matter.
 */
function continuesSignature(line) {
  const trimmed = line.trimEnd()
  if (trimmed === '') return false
  const last = trimmed[trimmed.length - 1]
  if (last !== '(' && last !== ',') return false
  let depth = 0
  for (let index = 0; index < trimmed.length; index += 1) {
    const char = trimmed[index]
    if (char === '(') depth += 1
    else if (char === ')') depth -= 1
  }
  return depth > 0
}

/** End line of a `{ … }` block starting at or after `fromIndex`. */
function braceBlockEnd(body, fromIndex, lineAt) {
  const open = body.indexOf('{', fromIndex)
  // A declaration without a body (`class Foo;`) must not borrow the next
  // block's braces: anything further than a line or two away is not "its" block.
  if (open === -1 || open - fromIndex > 400) return lineAt(fromIndex)
  let depth = 0
  for (let index = open; index < body.length; index += 1) {
    const char = body[index]
    if (char === '{') depth += 1
    else if (char === '}') {
      depth -= 1
      if (depth === 0) return lineAt(index)
    }
  }
  return lineAt(body.length - 1 < 0 ? 0 : body.length - 1)
}

/** Offset to start searching for a match's block brace from. */
function braceFrom(match) {
  return match[0].endsWith('{') ? match.index + match[0].length - 1 : match.index
}

/**
 * End line of an indentation block (python) starting at `fromIndex`.
 *
 * `lines` is the caller's single split of the body. Splitting here instead made
 * every symbol pay for a full copy of the file, which is O(symbols x bytes) and
 * turned a generated 500 KB module into a minute of blocked main thread.
 */
function indentBlockEnd(body, fromIndex, lineAt, lines) {
  const startLine = lineAt(fromIndex)
  const lineText = lines[startLine - 1] ?? ''
  let baseIndent = 0
  while (baseIndent < lineText.length && (lineText[baseIndent] === ' ' || lineText[baseIndent] === '\t')) baseIndent += 1
  const start = fromIndex === 0 ? 0 : body.lastIndexOf('\n', fromIndex - 1)
  let offset = start < 0 ? 0 : start
  let last = startLine
  let first = true
  for (let index = startLine; index < lines.length; index += 1) {
    const line = lines[index]
    const trimmed = line.trim()
    if (first) {
      first = false
      last = index + 1
      offset += line.length + 1
      continue
    }
    if (trimmed === '') {
      offset += line.length + 1
      continue
    }
    let indent = 0
    while (indent < line.length && (line[indent] === ' ' || line[indent] === '\t')) indent += 1
    if (indent <= baseIndent) return last
    last = index + 1
    offset += line.length + 1
  }
  return last
}

/** End line of a ruby `def … end` block. `lines` is the caller's single split. */
function keywordBlockEnd(body, fromIndex, lineAt, lines) {
  const startLine = lineAt(fromIndex)
  const lineText = lines[startLine - 1] ?? ''
  let baseIndent = 0
  while (baseIndent < lineText.length && (lineText[baseIndent] === ' ' || lineText[baseIndent] === '\t')) baseIndent += 1
  for (let index = startLine; index < lines.length; index += 1) {
    const line = lines[index]
    const trimmed = line.trim()
    if (trimmed === '') continue
    let indent = 0
    while (indent < line.length && (line[indent] === ' ' || line[indent] === '\t')) indent += 1
    if (trimmed === 'end' && indent <= baseIndent) return index + 1
  }
  return lines.length
}

/** Collect call sites; declaration lines and control-flow keywords are skipped. */
function genericCalls(body, lineAt, declarationLines) {
  const calls = []
  const seen = new Set()
  for (const match of body.matchAll(/\b([A-Za-z_][\w$]*)\s*\(/g)) {
    const name = match[1]
    if (GENERIC_NON_CALLS.has(name)) continue
    const line = lineAt(match.index)
    if (declarationLines.has(line)) continue
    const key = `${name}:${line}`
    if (seen.has(key)) continue
    seen.add(key)
    calls.push({ name, line, kind: match[0].startsWith('new ') ? 'construct' : 'call' })
  }
  return calls
}

/** Add a symbol unless the same (name, kind, line) was already recorded. */
function pushGenericSymbol(symbols, seen, draft) {
  if (draft.name === '' || draft.name === undefined) return
  // A linear scan here is O(symbols^2): a generated 1 MB file has thousands of
  // declarations and the whole index run would spend minutes proving uniqueness.
  const key = draft.kind + '\u0000' + draft.name + '\u0000' + draft.line
  if (seen.has(key)) return
  seen.add(key)
  symbols.push({ ...draft })
}

/** Does `line` fall inside one of the class ranges? */
function ownerAt(ranges, line) {
  let owner
  for (const range of ranges) {
    if (line >= range.line && line <= range.endLine) {
      if (owner === undefined || range.line >= owner.line) owner = range
    }
  }
  return owner
}

/** Extract imports as `{specifier, line, kind}` with a per-language function. */
function collectImports(profile, text, body, lineAt) {
  const imports = []
  for (const rule of profile.imports ?? []) {
    for (const match of text.matchAll(rule.pattern)) {
      const raw = match[rule.group ?? 1]
      if (raw === undefined || raw === '') continue
      for (const specifier of rule.split === true ? raw.split(/[,\s]+/).filter(Boolean) : [raw]) {
        imports.push({ specifier: rule.normalize === undefined ? specifier : rule.normalize(specifier), line: lineAt(match.index), kind: rule.kind ?? 'import' })
      }
    }
  }
  return { imports, body, lineAt }
}

/** Normalise a dotted/`::` module name to a stable specifier. */
function dottedSpecifier(value) {
  return String(value).replace(/::/g, '.').replace(/\\\\/g, '.').replace(/^\.+/, '')
}

/**
 * Python module specifier, keeping relative dots.
 *
 * Python spells a relative import with leading dots: `.base` is the sibling
 * module, `..pkg.mod` climbs one directory, and a bare `.` is the package
 * itself. The resolver only understands `./` and `../`, so the dots are
 * translated here. Stripping them (what `dottedSpecifier` does for the dotted
 * languages) would turn `.base` into an external package called `base`.
 */
function pythonModuleSpecifier(value) {
  const text = String(value)
  const rest = text.replace(/^\.+/, '')
  const leading = text.length - rest.length
  if (leading === 0) return text
  const prefix = leading === 1 ? './' : '../'.repeat(leading - 1)
  return `${prefix}${rest.replace(/\./g, '/')}`
}

/**
 * `require_relative` is anchored at the importing file, unlike `require`.
 * Marking it relative is what lets the resolver link the indexed file instead
 * of creating an external package named after the path.
 */
function relativeRequireSpecifier(value) {
  const text = String(value).trim().replace(/\\/g, '/')
  if (text === '' || text === '.' || text === '..') return text
  if (text.startsWith('./') || text.startsWith('../') || text.startsWith('/')) return text
  return `./${text}`
}

/**
 * Run one profile over a file.
 * @returns {{ language, file, symbols, imports, calls, relations }}
 */
function extractWithProfile(text, file, language, profile) {
  const body = profile.hashComments === true ? maskHashComments(text) : maskSlashComments(text)
  const lineAt = genericLineAt(body)
  const starts = lineAt.starts
  // Split once: `lines[line - 1]` per symbol is O(1), while splitting inside the
  // loop is O(files) per symbol and dominates a large-file index.
  const lines = body.split('\n')
  const symbols = []
  const seenSymbols = new Set()
  const declarationLines = new Set()

  // --- type-ish declarations -------------------------------------------------
  const classRanges = []
  for (const rule of profile.types ?? []) {
    for (const match of body.matchAll(rule.pattern)) {
      const name = match[rule.group ?? 1]
      if (name === undefined) continue
      const line = lineAt(match.index)
      const endLine = profile.block === 'indent'
        ? indentBlockEnd(body, match.index, lineAt, lines)
        : profile.block === 'keyword'
          ? keywordBlockEnd(body, match.index, lineAt, lines)
          : braceBlockEnd(body, braceFrom(match), lineAt)
      pushGenericSymbol(symbols, seenSymbols, {
        name,
        kind: rule.label ?? 'Class',
        line,
        endLine,
        scope: [],
        signature: (lines[line - 1] ?? '').trim().slice(0, 200),
        exported: profile.exported === undefined ? true : profile.exported(body, match.index),
      })
      declarationLines.add(line)
      classRanges.push({ name, line, endLine })
    }
  }

  // --- functions / methods ---------------------------------------------------
  const recordFunction = (name, line, braceIndex, rule) => {
    const owner = profile.methodsInTypes === false ? undefined : ownerAt(classRanges, line)
    const endLine = profile.block === 'indent'
      ? indentBlockEnd(body, braceIndex, lineAt, lines)
      : profile.block === 'keyword'
        ? keywordBlockEnd(body, braceIndex, lineAt, lines)
        : braceBlockEnd(body, braceIndex, lineAt)
    pushGenericSymbol(symbols, seenSymbols, {
      name,
      kind: owner === undefined ? (rule.label ?? 'Function') : 'Method',
      line,
      endLine,
      scope: owner === undefined ? [] : [owner.name],
      signature: (lines[line - 1] ?? '').trim().slice(0, 200),
      exported: profile.exported === undefined ? true : profile.exported(body, starts[line - 1] ?? 0),
      props: owner === undefined ? {} : { owner: owner.name },
    })
    declarationLines.add(line)
  }

  for (const rule of profile.functions ?? []) {
    for (const match of body.matchAll(rule.pattern)) {
      const name = match[rule.group ?? 1]
      if (name === undefined || name === '') continue
      if (GENERIC_NON_CALLS.has(name)) continue
      recordFunction(name, lineAt(match.index), braceFrom(match), rule)
    }
  }

  // A wrapped signature keeps its name on the first line and puts the closing
  // paren (and often the brace) further down. Joining a bounded window with
  // spaces keeps every offset aligned, so a same-line pattern can see the whole
  // signature without a newline-crossing quantifier -- those backtrack
  // catastrophically on generated sources (one 1 MB parser took 28 s).
  if (profile.block === 'brace') {
    for (let index = 0; index < lines.length; index += 1) {
      if (!continuesSignature(lines[index])) continue
      const window = lines.slice(index, Math.min(lines.length, index + 12)).join(' ')
      for (const rule of profile.functions ?? []) {
        rule.pattern.lastIndex = 0
        const match = rule.pattern.exec(window)
        rule.pattern.lastIndex = 0
        if (match === null) continue
        // The declaration must start on the line that opened the window. An
        // unanchored rule (`\bfunc ...`) would otherwise re-report a later,
        // complete declaration and pin it to this line.
        if (match.index >= lines[index].length) continue
        const name = match[rule.group ?? 1]
        if (name === undefined || name === '' || GENERIC_NON_CALLS.has(name)) continue
        const start = starts[index] ?? 0
        recordFunction(name, index + 1, start + match.index + match[0].length - 1, rule)
      }
    }
  }


  // A declaration form the profile's own rules do not cover still becomes a
  // symbol, so the resolver attaches a DEFINES edge instead of dropping the name.
  for (const rule of profile.fallback ?? []) {
    for (const match of body.matchAll(rule.pattern)) {
      const name = match[rule.group ?? 1]
      if (name === undefined || name === '') continue
      const line = lineAt(match.index)
      if (declarationLines.has(line)) continue
      const owner = profile.methodsInTypes === false ? undefined : ownerAt(classRanges, line)
      pushGenericSymbol(symbols, seenSymbols, {
        name,
        kind: owner === undefined ? (rule.label ?? 'Type') : 'Field',
        line,
        endLine: line,
        scope: owner === undefined ? [] : [owner.name],
        signature: (lines[line - 1] ?? '').trim().slice(0, 200),
        exported: true,
        props: owner === undefined ? {} : { owner: owner.name },
      })
      declarationLines.add(line)
    }
  }

  const { imports } = collectImports(profile, text, body, lineAt)
  const calls = genericCalls(body, lineAt, declarationLines)
  const relations = []
  for (const rule of profile.relations ?? []) {
    for (const match of body.matchAll(rule.pattern)) {
      const target = match[rule.group ?? 1]
      if (target === undefined || target === '') continue
      const parts = rule.split === true ? target.split(',').map((entry) => entry.trim()).filter(Boolean) : [target]
      parts.forEach((entry, index) => {
        const part = rule.normalize === undefined ? entry : rule.normalize(entry)
        if (part === '') return
        // `class X extends A implements B, C` yields one capture; the first
        // entry is heritage and the rest are contracts, so a rule can name both.
        relations.push({ type: index === 0 && rule.firstType !== undefined ? rule.firstType : rule.type, target: part, line: lineAt(match.index) })
      })
    }
  }

  return {
    language,
    file,
    symbols: symbols.sort((left, right) => left.line - right.line || left.name.localeCompare(right.name)),
    imports,
    calls,
    relations,
  }
}

// ----------------------------------------------------------------- profiles

const PYTHON_PROFILE = {
  block: 'indent',
  hashComments: true,
  types: [{ pattern: /\bclass\s+([A-Za-z_]\w*)/g, label: 'Class' }],
  functions: [{ pattern: /\b(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/g, label: 'Function' }],
  imports: [
    { pattern: /^[ \t]*import\s+([\w.]+(?:\s*,\s*[\w.]+)*)/gm, split: true, normalize: pythonModuleSpecifier },
    { pattern: /^[ \t]*from\s+([\w.]+)\s+import\b/gm, normalize: pythonModuleSpecifier },
  ],
  relations: [
    { type: 'INHERITS', pattern: /\bclass\s+[A-Za-z_]\w*\s*\(([^)]*)\)/g, split: true },
    { type: 'DECORATES', pattern: /^[ \t]*@([A-Za-z_][\w.]*)/gm },
  ],
  fallback: [
    { pattern: /^([A-Z][A-Z0-9_]{1,})\s*=/gm, label: 'Constant' },
    { pattern: /\btype\s+([A-Za-z_]\w*)\s*=/g, label: 'Type' },
  ],
}

const GO_PROFILE = {
  block: 'brace',
  types: [
    { pattern: /\btype\s+([A-Za-z_]\w*)\s+struct\b/g, label: 'Class' },
    { pattern: /\btype\s+([A-Za-z_]\w*)\s+interface\b/g, label: 'Interface' },
  ],
  functions: [{ pattern: /\bfunc\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)\s*\(/g, label: 'Function' }],
  imports: [{ pattern: /^[ \t]*(?:[\w.]+\s+)?"([\w./\-]+)"\s*$/gm, kind: 'import' }],
  relations: [],
}

const RUST_PROFILE = {
  block: 'brace',
  types: [
    { pattern: /\b(?:pub\s+)?struct\s+([A-Za-z_]\w*)/g, label: 'Struct' },
    { pattern: /\b(?:pub\s+)?enum\s+([A-Za-z_]\w*)/g, label: 'Enum' },
    { pattern: /\b(?:pub\s+)?trait\s+([A-Za-z_]\w*)/g, label: 'Trait' },
    { pattern: /\b(?:pub\s+)?mod\s+([A-Za-z_]\w*)/g, label: 'Module' },
  ],
  functions: [{ pattern: /\b(?:pub\s+)?(?:async\s+)?fn\s+([A-Za-z_]\w*)/g, label: 'Function' }],
  imports: [{ pattern: /^[ \t]*use\s+([\w:]+)/gm, normalize: dottedSpecifier, kind: 'use' }],
  relations: [
    { type: 'IMPLEMENTS', pattern: /\bimpl(?:<[^>]*>)?\s+([A-Za-z_]\w*(?:::\w+)*)\s+for\s+/g },
    { type: 'INHERITS', pattern: /\btrait[ \t]+[A-Za-z_]\w*[ \t]*:[ \t]*([A-Za-z_][\w \t,:]*)/g, split: true, normalize: dottedSpecifier },
  ],
}

const JAVA_PROFILE = {
  block: 'brace',
  types: [
    { pattern: /\b(?:public\s+|protected\s+|private\s+)?(?:abstract\s+|final\s+|static\s+|sealed\s+|non-sealed\s+)*(?:class|record)\s+([A-Za-z_]\w*)/g, label: 'Class' },
    { pattern: /\b(?:public\s+|protected\s+|private\s+)?interface\s+([A-Za-z_]\w*)/g, label: 'Interface' },
    { pattern: /\b(?:public\s+)?enum\s+([A-Za-z_]\w*)/g, label: 'Enum' },
  ],
  functions: [{ pattern: /\b(?:public\s+|protected\s+|private\s+|static\s+|final\s+|abstract\s+|synchronized\s+|native\s+|default\s+)*[\w<>\[\],.? \t]+[ \t]([A-Za-z_]\w*)[ \t]*\([^;{}\n]*\)[ \t]*(?:throws[ \t]+[\w., \t]+)?(?:\n[ \t]*){0,2}\{/g, label: 'Method' }],
  imports: [{ pattern: /^[ \t]*import\s+(?:static\s+)?([\w.]+(?:\.\*)?)\s*;/gm, normalize: dottedSpecifier }],
  relations: [
    { type: 'INHERITS', pattern: /\b(?:class|enum|record)[ \t]+\w+[^{;}\n]*?\bextends[ \t]+([A-Za-z_][\w.]*(?:[ \t]*,[ \t]*[A-Za-z_][\w.]*)*)/g, split: true },
    { type: 'IMPLEMENTS', pattern: /\b(?:class|enum|record)[ \t]+\w+[^{;}\n]*?\bimplements[ \t]+([A-Za-z_][\w.]*(?:[ \t]*,[ \t]*[A-Za-z_][\w.]*)*)/g, split: true },
    { type: 'INHERITS', pattern: /\binterface[ \t]+\w+[^{}\n]*?\bextends[ \t]+([A-Za-z_][\w.]*(?:[ \t]*,[ \t]*[A-Za-z_][\w.]*)*)/g, split: true },
  ],
}

/** Kotlin/Swift heritage lists look like `Base(), Store`, drop the call. */
function stripCallParens(value) {
  return String(value).replace(/\([^)]*\)/g, '').trim()
}

const KOTLIN_PROFILE = {
  block: 'brace',
  types: [
    { pattern: /\b(?:data\s+|sealed\s+|abstract\s+|open\s+|internal\s+|private\s+)*class\s+([A-Za-z_]\w*)/g, label: 'Class' },
    { pattern: /\binterface\s+([A-Za-z_]\w*)/g, label: 'Interface' },
    { pattern: /\bobject\s+([A-Za-z_]\w*)/g, label: 'Class' },
    { pattern: /\benum\s+class\s+([A-Za-z_]\w*)/g, label: 'Enum' },
  ],
  functions: [{ pattern: /\bfun\s+(?:<[^>]*>\s*)?(?:[\w.]+\.)?([A-Za-z_]\w*)\s*\(/g, label: 'Function' }],
  imports: [{ pattern: /^[ \t]*import\s+([\w.]+(?:\.\*)?)/gm, normalize: dottedSpecifier }],
  relations: [
    { type: 'IMPLEMENTS', firstType: 'INHERITS', pattern: /\bclass[ \t]+\w+[^{}\n]*?:[ \t]*([A-Za-z_][\w.<>]*(?:[ \t]*\([^)\n]*\))?(?:[ \t]*,[ \t]*[A-Za-z_][\w.<>]*(?:[ \t]*\([^)\n]*\))?)*)/g, split: true, normalize: stripCallParens },
    { type: 'INHERITS', pattern: /\binterface[ \t]+\w+[ \t]*:[ \t]*([A-Za-z_][\w., \t]*)/g, split: true },
  ],
}

const CSHARP_PROFILE = {
  block: 'brace',
  types: [
    { pattern: /\b(?:public\s+|internal\s+|private\s+|protected\s+|sealed\s+|abstract\s+|static\s+|partial\s+)*(?:class|record)\s+([A-Za-z_]\w*)/g, label: 'Class' },
    { pattern: /\b(?:public\s+|internal\s+|partial\s+)*interface\s+([A-Za-z_]\w*)/g, label: 'Interface' },
    { pattern: /\b(?:public\s+|internal\s+)*enum\s+([A-Za-z_]\w*)/g, label: 'Enum' },
    { pattern: /\bstruct\s+([A-Za-z_]\w*)/g, label: 'Struct' },
  ],
  functions: [{ pattern: /\b(?:public\s+|private\s+|protected\s+|internal\s+|static\s+|virtual\s+|override\s+|async\s+|sealed\s+|partial\s+)*[\w<>\[\],.? \t]+[ \t]([A-Za-z_]\w*)[ \t]*\([^;{}\n]*\)[ \t]*(?:\n[ \t]*){0,2}\{/g, label: 'Method' }],
  imports: [{ pattern: /^[ \t]*using\s+(?:static\s+)?([\w.]+)\s*;/gm, normalize: dottedSpecifier }],
  relations: [
    { type: 'IMPLEMENTS', firstType: 'INHERITS', pattern: /\b(?:class|record|struct)[ \t]+\w+[^{:;}\n]*?:[ \t]*([A-Za-z_][\w.<>]*(?:[ \t]*,[ \t]*[A-Za-z_][\w.<>]*)*)/g, split: true },
    { type: 'INHERITS', pattern: /\binterface[ \t]+\w+[ \t]*:[ \t]*([A-Za-z_][\w., \t]*)/g, split: true },
  ],
}

const CPP_PROFILE = {
  block: 'brace',
  types: [
    { pattern: /\b(?:class|struct)\s+([A-Za-z_]\w*)/g, label: 'Class' },
    { pattern: /\bnamespace\s+([A-Za-z_]\w*)/g, label: 'Module' },
  ],
  functions: [{ pattern: /^[ \t]*(?:template[ \t]*<[^>\n]*>[ \t]*)?[\w:<>,*& \t]+?\b([A-Za-z_]\w*)[ \t]*\([^;{}\n]*\)[ \t]*(?:const[ \t]*)?(?:\n[ \t]*){0,2}\{/gm, label: 'Function' }],
  imports: [
    { pattern: /^[ \t]*#\s*include\s+[<"]([^>"]+)[>"]/gm, kind: 'include' },
    { pattern: /^[ \t]*(?:using|import)\s+([\w.]+)\s*;/gm, normalize: dottedSpecifier },
  ],
  relations: [
    { type: 'INHERITS', pattern: /\b(?:class|struct)[ \t]+\w+[ \t]*:[ \t]*(?:public|protected|private|virtual)?[ \t]*([A-Za-z_][\w:, \t]*)/g, split: true },
  ],
}

const PHP_PROFILE = {
  block: 'brace',
  types: [
    { pattern: /\b(?:final\s+|abstract\s+)*class\s+([A-Za-z_]\w*)/g, label: 'Class' },
    { pattern: /\binterface\s+([A-Za-z_]\w*)/g, label: 'Interface' },
    { pattern: /\btrait\s+([A-Za-z_]\w*)/g, label: 'Trait' },
  ],
  functions: [{ pattern: /\bfunction\s+&?([A-Za-z_]\w*)\s*\(/g, label: 'Function' }],
  imports: [{ pattern: /^[ \t]*use\s+([\w\\]+)/gm, normalize: (value) => String(value).replace(/\\/g, '.') }],
  relations: [
    { type: 'INHERITS', pattern: /\bclass\s+\w+\s+extends\s+([\w\\]+)/g, normalize: (value) => String(value).replace(/\\/g, '.') },
    { type: 'IMPLEMENTS', pattern: /\b(?:class|enum)[ \t]+\w+[^{}\n]*?\bimplements[ \t]+([\w\\, \t]+)/g, split: true },
  ],
}

const RUBY_PROFILE = {
  block: 'keyword',
  hashComments: true,
  types: [
    { pattern: /^[ \t]*class\s+([A-Z]\w*)/gm, label: 'Class' },
    { pattern: /^[ \t]*module\s+([A-Z]\w*)/gm, label: 'Module' },
  ],
  functions: [{ pattern: /^[ \t]*def\s+(?:self\.)?([A-Za-z_]\w*[?!=]?)/gm, label: 'Method' }],
  imports: [
    { pattern: /^[ \t]*require_relative\s+['"]([^'"]+)['"]/gm, kind: 'require', normalize: relativeRequireSpecifier },
    { pattern: /^[ \t]*require\s+['"]([^'"]+)['"]/gm, kind: 'require' },
  ],
  relations: [
    { type: 'INHERITS', pattern: /^[ \t]*class\s+\w+\s*<\s*([A-Z]\w*(?:::[A-Z]\w*)*)/gm, normalize: (value) => String(value).replace(/::/g, '.') },
    { type: 'USAGE', pattern: /^[ \t]*include\s+([A-Z]\w*(?:::[A-Z]\w*)*)/gm, normalize: (value) => String(value).replace(/::/g, '.') },
  ],
  methodsInTypes: false,
}

const SWIFT_PROFILE = {
  block: 'brace',
  types: [
    { pattern: /\b(?:final\s+|public\s+|internal\s+|private\s+|open\s+)*class\s+([A-Za-z_]\w*)/g, label: 'Class' },
    { pattern: /\bstruct\s+([A-Za-z_]\w*)/g, label: 'Struct' },
    { pattern: /\benum\s+([A-Za-z_]\w*)/g, label: 'Enum' },
    { pattern: /\bprotocol\s+([A-Za-z_]\w*)/g, label: 'Interface' },
    { pattern: /\bextension\s+([A-Za-z_]\w*)/g, label: 'Class' },
  ],
  functions: [{ pattern: /\bfunc\s+([A-Za-z_]\w*)/g, label: 'Function' }],
  imports: [{ pattern: /^[ \t]*import\s+([\w.]+)/gm, kind: 'import' }],
  relations: [
    { type: 'IMPLEMENTS', firstType: 'INHERITS', pattern: /\b(?:class|struct|enum|extension)[ \t]+\w+[^{}\n]*?:[ \t]*([A-Za-z_][\w.]*(?:[ \t]*,[ \t]*[A-Za-z_][\w.]*)*)/g, split: true },
  ],
}

// ----------------------------------------------------------------- extractors

function extractPython(text, file) {
  return extractWithProfile(text, file, 'python', PYTHON_PROFILE)
}

function extractGo(text, file) {
  return extractWithProfile(text, file, 'go', GO_PROFILE)
}

function extractRust(text, file) {
  return extractWithProfile(text, file, 'rust', RUST_PROFILE)
}

function extractJava(text, file) {
  return extractWithProfile(text, file, 'java', JAVA_PROFILE)
}

function extractKotlin(text, file) {
  return extractWithProfile(text, file, 'kotlin', KOTLIN_PROFILE)
}

function extractCSharp(text, file) {
  return extractWithProfile(text, file, 'csharp', CSHARP_PROFILE)
}

function extractCpp(text, file) {
  return extractWithProfile(text, file, 'cpp', CPP_PROFILE)
}

function extractC(text, file) {
  return extractWithProfile(text, file, 'c', CPP_PROFILE)
}

function extractPhp(text, file) {
  return extractWithProfile(text, file, 'php', PHP_PROFILE)
}

function extractRuby(text, file) {
  return extractWithProfile(text, file, 'ruby', RUBY_PROFILE)
}

function extractSwift(text, file) {
  return extractWithProfile(text, file, 'swift', SWIFT_PROFILE)
}
