// Loom host half — Swift extractor.
//
// Placeholder: the registry needs the symbol so the language list stays stable
// while extractors land one at a time. Replaced by the real pass.

function extractSwift(text, file) {
  return { language: 'swift', file, symbols: [], imports: [], calls: [], relations: [] }
}
