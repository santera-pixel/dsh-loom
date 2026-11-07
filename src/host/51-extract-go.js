// Loom host half — Go extractor.
//
// Placeholder: the registry needs the symbol so the language list stays stable
// while extractors land one at a time. Replaced by the real pass.

function extractGo(text, file) {
  return { language: 'go', file, symbols: [], imports: [], calls: [], relations: [] }
}
