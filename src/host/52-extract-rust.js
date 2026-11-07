// Loom host half — Rust extractor.
//
// Placeholder: the registry needs the symbol so the language list stays stable
// while extractors land one at a time. Replaced by the real pass.

function extractRust(text, file) {
  return { language: 'rust', file, symbols: [], imports: [], calls: [], relations: [] }
}
