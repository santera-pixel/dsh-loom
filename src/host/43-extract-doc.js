// Loom host half — Markdown extraction.
//
// Docs are part of the memory: headings become Section nodes and relative links
// become REFERENCES_FILE candidates, so "where is this documented?" is a graph
// query rather than a grep across the repo.

/** Extract headings and relative links from a Markdown document. */
function extractMarkdown(text, file) {
  const symbols = []
  const imports = []
  const calls = []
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
        scope: [],
        signature: trimText(line.trim(), 160),
        exported: false,
        props: { level: heading[1].length, anchor: count === 1 ? anchorBase : `${anchorBase}-${count - 1}` },
      })
    }
    for (const match of line.matchAll(/\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
      const target = match[1]
      if (/^(?:[a-z]+:|\/\/|#)/i.test(target)) continue
      imports.push({ specifier: target.split('#')[0], line: lineNumber, kind: 'link' })
    }
  }

  return { language: 'markdown', file, symbols, imports, calls }
}
