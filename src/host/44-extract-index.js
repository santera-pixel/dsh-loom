// Loom host half, extractor registry.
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
 * Source languages with no symbol extractor that still get a MENTIONS pass.
 *
 * `unknown` is deliberately absent. It is the walker's catch-all for LICENSE,
 * .map, .log and .uplugin files, and tokenising those bytes produced edges like
 * `LICENSE -> Files [Section]`: an identifier-shaped word in prose is not a
 * mention of a declaration. A language has to be *named* to earn the pass.
 */
const MENTION_LANGUAGES = new Set([
  'scala', 'groovy', 'fsharp', 'objectivec', 'lua', 'perl', 'r', 'julia', 'elixir', 'erlang',
  'haskell', 'ocaml', 'dart', 'zig', 'nim', 'clojure', 'vue', 'svelte', 'shell', 'powershell',
  'batch', 'sql', 'protobuf', 'graphql', 'cmake',
])

/** Per-file ceiling on MENTIONS relations; the run report says when it was hit. */
const MENTION_CAP = 200

/** Identifier-shaped token, 2 to 80 characters, the same shape the doc extractor accepts. */
const MENTION_TOKEN = /[A-Za-z_$][A-Za-z0-9_$]{1,79}/g

/** Does this language get the MENTIONS fallback instead of a symbol extractor? */
function hasMentionFallback(language) {
  return MENTION_LANGUAGES.has(language)
}

/**
 * Bounded MENTIONS pass for a language with no symbol extractor.
 *
 * The resolver keeps a mention only when it names exactly one existing
 * declaration, so this cannot invent a node. `#` comments are left in place:
 * masking them needs per-language quote rules, and a mention is a weak edge.
 */
function extractMentions(text, file, language) {
  const draft = emptyExtract(language, file)
  draft.mentionsCapped = false
  draft.mentionFallback = true
  // A NUL means the walker handed us a binary; tokenising it would only produce noise.
  if (typeof text !== 'string' || text === '' || text.includes('\u0000')) return draft
  const body = maskSlashComments(text)
  const lineAt = genericLineAt(body)
  const seen = new Set()
  for (const match of body.matchAll(MENTION_TOKEN)) {
    const token = match[0]
    if (GENERIC_NON_CALLS.has(token) || seen.has(token)) continue
    if (draft.relations.length >= MENTION_CAP) {
      draft.mentionsCapped = true
      break
    }
    seen.add(token)
    draft.relations.push({ type: 'MENTIONS', target: token, line: lineAt(match.index) })
  }
  return draft
}

/** Normalise an extractor result to the shape the resolver consumes. */
function normaliseExtract(language, file, result) {
  const draft = withManifest(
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
  if (result.mentionsCapped === true) draft.mentionsCapped = true
  if (result.mentionFallback === true) draft.mentionFallback = true
  return draft
}

/**
 * Run the best extractor for a file and normalise its output.
 * Filename extractors win; the language table is the fallback; a language with
 * neither still gets the bounded MENTIONS pass.
 */
function extractSource(text, file, language) {
  const byName = typeof file === 'string' ? fileExtractorFor(file) : undefined
  const extractor = byName !== undefined ? byName.run : EXTRACTORS[language]
  if (extractor === undefined) {
    if (!hasMentionFallback(language)) return emptyExtract(language, file)
    try {
      return normaliseExtract(language, file, extractMentions(text, file, language))
    } catch (error) {
      return { ...emptyExtract(language, file), warnings: [], error: errorText(error) }
    }
  }
  try {
    const result = extractor(text, file)
    if (result === null || typeof result !== 'object') return emptyExtract(language, file)
    return normaliseExtract(language, file, result)
  } catch (error) {
    // A hostile or exotic file must never abort a whole index run.
    return { language, file, symbols: [], imports: [], calls: [], relations: [], warnings: [], error: errorText(error) }
  }
}

