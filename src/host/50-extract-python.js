// Loom host half — Python extractor.
//
// Placeholder: the registry needs the symbol so the language list stays stable
// while extractors land one at a time. Replaced by the real pass.

function extractPython(text, file) {
  return { language: 'python', file, symbols: [], imports: [], calls: [], relations: [] }
}
