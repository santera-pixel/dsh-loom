// Loom host half, plugin exports.
//
// The harness loads this module once per profile: `inject` names the services
// the mount needs, `apply` wires the store, the HTTP surface and the tools, and
// every registration is disposed through ctx.effect so a plugin reload leaves no
// half-mounted routes or tools behind.

export const name = 'dsh-loom'

/** Host services this plugin mounts against. */
export const inject = ['webServer', 'tools']

/**
 * Internals exposed for the test suites.
 *
 * They are stable enough to test against and deliberately not part of the tool
 * or HTTP surface: nothing outside tests should call them.
 */
export const internals = {
  LoomGraph,
  LoomStore,
  makeNode,
  makeEdge,
  extractSource,
  extractJavaScript,
  extractMarkdown,
  parseYamlDocuments,
  extractDockerfile,
  extractCompose,
  extractKubernetes,
  extractKustomize,
  extractHelmChart,
  extractTerraform,
  extractMakefile,
  extractCi,
  extractAnsible,
  extractPackageJson,
  extractTsconfig,
  extractPyproject,
  extractGoMod,
  extractCargoToml,
  extractPom,
  extractYamlDocument,
  parseLooseJson,
  fileExtractorFor,
  resolveAliasedFile,
  resolveRelativeFile,
  buildGraph,
  walkRepository,
  inspectRoot,
  listDirectory,
  listRoots,
  qualifiedNameOf,
  nodeIdOf,
  edgeIdOf,
  compileGlobs,
  parseGitignoreText,
  gitignoreMatch,
  gitignoreIgnores,
  writeJsonAtomic,
  graphSchemaSummary,
  createLoomHandler,
  startIndex,
  waitForIndex,
  searchGraph,
  getCodeSnippet,
  searchCode,
  outlineFile,
  symbolRelations,
  runCypher,
  unsupportedCypher,
  TRACE_MODES,
  traceEdgeTypes,
  tracePath,
  parseUnifiedDiff,
  overlapsRanges,
  callersOf,
  riskOf,
  detectChanges,
  compareGraphs,
  computeArchitecture,
  graphCoverage,
  capGraphNodes,
  churnByFile,
  churnByFile,
  capGraphNodes,
  churnByFile,
  capGraphNodes,
  ingestTracePairs,
  ADR_SECTIONS,
  emptyAdr,
  readAdr,
  writeAdr,
  setAdrSections,
}


/**
 * Mount Loom.
 * @param {import('cordis').Context} ctx
 */
export function apply(ctx) {
  const store = new LoomStore()

  // Routes are mounted synchronously (their handler awaits the store itself);
  // the first load runs in the background so plugin mount stays cheap.
  const handler = createLoomHandler({ store })
  ctx.effect(
    () => ctx.webServer.register({ kind: 'prefix', path: ROUTE_PREFIX, handler }),
    'dsh-loom: routes',
  )

  const disposeTools = registerLoomTools(ctx, store)
  ctx.effect(() => disposeTools, 'dsh-loom: tools')

  void store
    .load()
    .then(() => {
      const count = store.listProjects().length
      console.log(`[dsh-loom] host mounted; ${count} project${count === 1 ? '' : 's'} in ${store.home}`)
    })
    .catch((error) => {
      console.warn('[dsh-loom] store failed to load:', errorText(error))
    })
}
