// Loom host half — Ruby extractor.
//
// Placeholder: the registry needs the symbol so the language list stays stable
// while extractors land one at a time. Replaced by the real pass.

function extractRuby(text, file) {
  return { language: 'ruby', file, symbols: [], imports: [], calls: [], relations: [] }
}
