// Loom host half — extractor registry.
//
// Two lookup tables keep the indexer language-agnostic. Filename-driven
// extractors (Dockerfile, compose, CI, manifests) are consulted first because
// their identity lives in the name, not the extension: `docker-compose.yml` and
// a Kubernetes manifest are both `yaml`, and only the name separates them. The
// language table then covers ordinary source files. An unknown file is still
// indexed as a File node (so coverage counts it and the tree is complete); it
// simply contributes no symbols until an extractor is registered.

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
  // Declarative languages have no symbol grammar; the filename extractors above
  // catch the named ones, and these entries cover the rest (a Makefile fragment,
  // a Terraform module, an unnamed Kubernetes manifest).
  yaml: extractYamlDocument,
  terraform: extractTerraform,
  hcl: extractTerraform,
  make: extractMakefile,
  docker: extractDockerfile,
})

/** Empty extractor result, including the optional manifest fields. */
function emptyExtract(language, file) {
  return { language, file, symbols: [], imports: [], calls: [], relations: [] }
}

/** Copy the optional manifest fields when an extractor produced them. */
function withManifest(draft, result) {
  if (result.manifest !== undefined && result.manifest !== null) draft.manifest = result.manifest
  if (Array.isArray(result.manifestPackages) && result.manifestPackages.length > 0) draft.manifestPackages = result.manifestPackages
  return draft
}

/** Does Loom have any extractor (by name or by language) for this file? */
function hasExtractor(language, file) {
  if (file !== undefined && fileExtractorFor(file) !== undefined) return true
  return EXTRACTORS[language] !== undefined
}

/**
 * Run the best extractor for a file and normalise its output.
 * Filename extractors win; the language table is the fallback.
 */
function extractSource(text, file, language) {
  const byName = typeof file === 'string' ? fileExtractorFor(file) : undefined
  const extractor = byName !== undefined ? byName.run : EXTRACTORS[language]
  if (extractor === undefined) return emptyExtract(language, file)
  try {
    const result = extractor(text, file)
    if (result === null || typeof result !== 'object') return emptyExtract(language, file)
    return withManifest(
      {
        language,
        file,
        symbols: Array.isArray(result.symbols) ? result.symbols : [],
        imports: Array.isArray(result.imports) ? result.imports : [],
        calls: Array.isArray(result.calls) ? result.calls : [],
        relations: Array.isArray(result.relations) ? result.relations : [],
        warnings: Array.isArray(result.warnings) ? result.warnings : [],
      },
      result,
    )
  } catch (error) {
    // A hostile or exotic file must never abort a whole index run.
    return { language, file, symbols: [], imports: [], calls: [], relations: [], warnings: [], error: errorText(error) }
  }
}

