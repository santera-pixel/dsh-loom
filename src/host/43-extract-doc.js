// Loom host half, Markdown extraction.
//
// Docs are part of the memory: headings become Section nodes, relative links
// become REFERENCES_FILE candidates, and inline code spans become MENTIONS
// relations so "where is this documented?" is a graph query rather than a grep
// across the repo.

/** Tokens that look like identifiers in prose but are not worth resolving. */
const DOC_MENTION_STOPLIST = new Set([
  'npm', 'yarn', 'pnpm', 'node', 'git', 'json', 'yaml', 'yml', 'toml', 'bash', 'shell',
  'true', 'false', 'null', 'undefined', 'string', 'number', 'boolean', 'object', 'array',
  'todo', 'fixme', 'note', 'example', 'default', 'optional', 'required', 'readme',
])

/** A prose token only counts as a mention when it is shaped like a symbol. */
function docMentionToken(raw) {
  const token = String(raw).trim().replace(/\(\)$/, '')
  if (token.length < 2 || token.length > 80) return ''
  if (!/^[A-Za-z_$][A-Za-z0-9_$]*(?:[.#:][A-Za-z0-9_$]+)*$/.test(token)) return ''
  if (DOC_MENTION_STOPLIST.has(token.toLowerCase())) return ''
  return token
}

/** Extract headings, relative links and code-span mentions from Markdown. */
function extractMarkdown(text, file) {
  const symbols = []
  const imports = []
  const calls = []
  const relations = []
  const mentioned = new Set()
  const lines = text.split('\n')
  const fence = { open: false }
  const seenAnchors = new Map()
  let inFrontMatter = lines.length > 0 && lines[0].trim() === '---'

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    const lineNumber = index + 1
    if (inFrontMatter) {
      if (index > 0 && line.trim() === '---') inFrontMatter = false
      continue
    }
    if (/^\s*(```|~~~)/.test(line)) {
      fence.open = !fence.open
      continue
    }
    if (fence.open) continue
    const heading = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line)
    if (heading !== null) {
      const anchorBase = heading[2]
        .toLowerCase()
        .replace(/[`*_]/g, '')
        .replace(/[^a-z0-9\s-]+/g, '')
        .trim()
        .replace(/\s+/g, '-')
      const count = (seenAnchors.get(anchorBase) ?? 0) + 1
      seenAnchors.set(anchorBase, count)
      symbols.push({
        name: heading[2].replace(/[`*_]/g, '').trim(),
        kind: 'Section',
        line: lineNumber,
        endLine: lineNumber,
        level: heading[1].length,
        scope: [],
        signature: trimText(line.trim(), 160),
        exported: false,
        props: { level: heading[1].length, anchor: count === 1 ? anchorBase : `${anchorBase}-${count - 1}` },
      })
    }
    // A link match requires the literal `](`, so a line without it cannot hold
    // one. Without this guard every `[` on a minified 200 KB line started a
    // scan to end-of-line looking for a `]` that never comes: O(n^2) per line.
    if (line.includes('](')) {
      for (const match of line.matchAll(/\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
        const target = match[1]
        if (/^(?:[a-z]+:|\/\/|#)/i.test(target)) continue
        imports.push({ specifier: target.split('#')[0], line: lineNumber, kind: 'link' })
      }
    }
    if (relations.length < 200) {
      for (const match of line.matchAll(/`([^`\n]+)`/g)) {
        const token = docMentionToken(match[1])
        if (token === '' || mentioned.has(token)) continue
        mentioned.add(token)
        relations.push({ type: 'MENTIONS', target: token, line: lineNumber })
        if (relations.length >= 200) break
      }
    }
  }

  // A section owns the lines up to the next heading of the same or higher level,
  // so `enclosingSection(file, line)` (and the panel's outline) have real spans.
  for (let index = 0; index < symbols.length; index += 1) {
    let endLine = lines.length
    for (let next = index + 1; next < symbols.length; next += 1) {
      if (symbols[next].level <= symbols[index].level) {
        endLine = symbols[next].line - 1
        break
      }
    }
    if (endLine < symbols[index].line) endLine = symbols[index].line
    symbols[index].endLine = endLine
    delete symbols[index].level
  }

  return { language: 'markdown', file, symbols, imports, calls, relations }
}
