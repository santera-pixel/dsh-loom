// Loom host half — C and C++ extractors.
//
// Placeholder: the registry needs the symbols so the language list stays stable
// while extractors land one at a time. Replaced by the real pass.

function extractCpp(text, file) {
  return { language: 'cpp', file, symbols: [], imports: [], calls: [], relations: [] }
}

function extractC(text, file) {
  return { language: 'c', file, symbols: [], imports: [], calls: [], relations: [] }
}
