// Loom host half — C# extractor.
//
// Placeholder: the registry needs the symbol so the language list stays stable
// while extractors land one at a time. Replaced by the real pass.

function extractCSharp(text, file) {
  return { language: 'csharp', file, symbols: [], imports: [], calls: [], relations: [] }
}
