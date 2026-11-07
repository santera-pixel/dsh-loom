// Loom host half — PHP extractor.
//
// Placeholder: the registry needs the symbol so the language list stays stable
// while extractors land one at a time. Replaced by the real pass.

function extractPhp(text, file) {
  return { language: 'php', file, symbols: [], imports: [], calls: [], relations: [] }
}
