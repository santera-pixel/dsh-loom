// Loom host half — Java and Kotlin extractors.
//
// Placeholder: the registry needs the symbols so the language list stays stable
// while extractors land one at a time. Replaced by the real pass.

function extractJava(text, file) {
  return { language: 'java', file, symbols: [], imports: [], calls: [], relations: [] }
}

function extractKotlin(text, file) {
  return { language: 'kotlin', file, symbols: [], imports: [], calls: [], relations: [] }
}
