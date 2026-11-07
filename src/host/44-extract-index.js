// Loom host half — extractor registry.
//
// One lookup table keeps the indexer language-agnostic: an unknown language is
// still indexed as a File node (so coverage counts it and the tree is complete),
// it simply contributes no symbols until an extractor is registered.

/** language id -> extractor(text, file) */
const EXTRACTORS = Object.freeze({
  javascript: extractJavaScript,
  typescript: extractJavaScript,
  markdown: extractMarkdown,
  python: extractPython,
  go: extractGo,
  rust: extractRust,
  java: extractJava,
  kotlin: extractKotlin,
  csharp: extractCSharp,
  c: extractC,
  cpp: extractCpp,
  php: extractPhp,
  ruby: extractRuby,
  swift: extractSwift,
})

/** Does Loom have a symbol extractor for this language? */
function hasExtractor(language) {
  return EXTRACTORS[language] !== undefined
}

/** Normalise extractor output: always the same four arrays. */
function extractSource(text, file, language) {
  const extractor = EXTRACTORS[language]
  if (extractor === undefined) return { language, file, symbols: [], imports: [], calls: [], relations: [] }
  try {
    const result = extractor(text, file)
    return {
      language,
      file,
      symbols: Array.isArray(result.symbols) ? result.symbols : [],
      imports: Array.isArray(result.imports) ? result.imports : [],
      calls: Array.isArray(result.calls) ? result.calls : [],
      relations: Array.isArray(result.relations) ? result.relations : [],
    }
  } catch (error) {
    // A hostile or exotic file must never abort a whole index run.
    return { language, file, symbols: [], imports: [], calls: [], relations: [], error: errorText(error) }
  }
}
