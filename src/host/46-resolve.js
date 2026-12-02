// Loom host half, turning extraction results into a graph.
//
// This is the only place that decides node identity and edge shape, so the
// extractors stay pure data producers. The resolver links imports to files or
// packages, calls to definitions, and records everything it could not resolve
// in the report instead of silently dropping it.

/** Extensions tried when a relative import omits one. */
const RESOLVE_EXTENSIONS = Object.freeze([
  '.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.json', '.vue', '.svelte', '.py', '.go', '.rs', '.java', '.kt', '.php', '.rb',
])

/** Extensions for index-file resolution. */
const INDEX_EXTENSIONS = Object.freeze(['/index.ts', '/index.tsx', '/index.js', '/index.jsx', '/index.mjs', '/mod.rs', '/__init__.py'])

/** Posix dirname that returns '.' for top-level files. */
function dirnamePosix(file) {
  const index = file.lastIndexOf('/')
  return index === -1 ? '.' : file.slice(0, index)
}

/** Join a posix base directory with a relative specifier, normalising .. */
function joinPosix(base, specifier) {
  const parts = base === '.' || base === '' ? [] : base.split('/')
  for (const segment of String(specifier).split('/')) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') parts.pop()
    else parts.push(segment)
  }
  return parts.join('/')
}

/** True when the specifier is a relative path (not a package, not a URL). */
function isRelativeSpecifier(specifier) {
  return specifier.startsWith('./') || specifier.startsWith('../') || specifier === '.' || specifier === '..'
}

/** True when the specifier is a Node builtin. */
function isBuiltinSpecifier(specifier) {
  return specifier.startsWith('node:')
}

/** Qualified name for a File node: path segments, extension folded away. */
function fileQName(projectId, file, graph) {
  const segments = normalizeRel(file).split('/')
  const last = segments.pop() ?? ''
  const stem = last.replace(/\.[^.]+$/, '')
  const base = [projectId, ...segments, stem].filter(Boolean).join('.')
  if (graph === undefined || !graph.byQName.has(base)) return base
  const extension = (last.match(/(\.[^.]+)$/) ?? ['', 'file'])[1].replace('.', '_')
  return `${base}_${extension}`
}

/** Qualified name for a Package node. */
function packageQName(projectId, specifier) {
  return `${projectId}.pkg.${specifier.replace(/[^A-Za-z0-9._@/-]/g, '_')}`
}

/** Deepest symbol whose line span contains `line` in one file. */
function enclosingSymbol(symbols, line) {
  let best
  for (const symbol of symbols) {
    if (line < symbol.line) continue
    if (line > (symbol.endLine || symbol.line)) continue
    if (best === undefined || symbol.line >= best.line) best = symbol
  }
  return best
}

/**
 * Build a LoomGraph from a walk result plus per-file extraction results.
 * `extracts` is a Map<rel, extractor output>.
 */
function buildGraph(input) {
  const { project, files, directories = [], extracts, settings } = input
  const graph = new LoomGraph(project)
  const report = {
    unresolvedImports: [],
    unresolvedCalls: [],
    unresolvedRelations: [],
    symbols: 0,
    languages: {},
    extractorErrors: [],
    extractorWarnings: [],
    mentions: 0,
    mentionsCapped: 0,
  }

  // --- project + folder skeleton -------------------------------------------------
  const projectNode = graph.addNode({
    id: nodeIdOf(project.id, 'Project', project.id),
    label: 'Project',
    name: project.name,
    qname: project.id,
    file: '',
    line: 0,
    endLine: 0,
    props: { root: project.root },
  })

  const folderNodes = new Map()
  const ensureFolder = (rel) => {
    if (rel === '' || rel === '.') return projectNode
    const existing = folderNodes.get(rel)
    if (existing !== undefined) return existing
    const parentRel = dirnamePosix(rel)
    const parentNode = ensureFolder(parentRel)
    const node = graph.addNode({
      id: nodeIdOf(project.id, 'Folder', `${project.id}.${rel.replace(/\//g, '.')}`),
      label: 'Folder',
      name: rel.slice(rel.lastIndexOf('/') + 1),
      qname: `${project.id}.${rel.replace(/\//g, '.')}`,
      file: '',
      props: { path: rel },
    })
    folderNodes.set(rel, node)
    graph.addEdge({ type: 'CONTAINS_FOLDER', from: parentNode.id, to: node.id })
    return node
  }
  for (const directory of [...directories].sort((left, right) => left.length - right.length || left.localeCompare(right))) {
    ensureFolder(normalizeRel(directory))
  }

  // --- file nodes -----------------------------------------------------------------
  const fileNodes = new Map()
  const lowerFileMap = new Map()
  for (const entry of files) {
    const parentNode = ensureFolder(dirnamePosix(entry.rel))
    const node = graph.addNode({
      id: nodeIdOf(project.id, 'File', fileQName(project.id, entry.rel)),
      label: 'File',
      name: entry.rel.slice(entry.rel.lastIndexOf('/') + 1),
      qname: fileQName(project.id, entry.rel),
      file: entry.rel,
      props: { language: entry.language, bytes: entry.size },
    })
    fileNodes.set(entry.rel, node)
    lowerFileMap.set(entry.rel.toLowerCase(), entry.rel)
    graph.addEdge({ type: 'CONTAINS_FILE', from: parentNode.id, to: node.id })
    report.languages[entry.language] = (report.languages[entry.language] ?? 0) + 1
  }

  // --- symbols --------------------------------------------------------------------
  const symbolsByFile = new Map()
  for (const [rel, extract] of extracts) {
    const fileNode = fileNodes.get(rel)
    if (fileNode === undefined) continue
    if (extract.error !== undefined) report.extractorErrors.push({ file: rel, error: extract.error })
    for (const warning of Array.isArray(extract.warnings) ? extract.warnings : []) report.extractorWarnings.push({ file: rel, warning })
    if (extract.mentionsCapped === true) report.mentionsCapped += 1
    const localSymbols = []
    const scopeNodes = new Map()
    for (const symbol of extract.symbols) {
      const scope = Array.isArray(symbol.scope) ? symbol.scope.filter((part) => typeof part === 'string') : []
      const qname = qualifiedNameOf(project.id, rel, scope, symbol.name)
      const parentNode = scope.length > 0 ? scopeNodes.get(scope[scope.length - 1]) : undefined
      const node = graph.addNode({
        id: nodeIdOf(project.id, symbol.kind, qname),
        label: symbol.kind,
        name: symbol.name,
        qname,
        file: rel,
        line: symbol.line,
        endLine: symbol.endLine ?? symbol.line,
        parent: parentNode?.id ?? fileNode.id,
        props: {
          ...symbol.props,
          signature: symbol.signature ?? '',
          exported: symbol.exported === true,
        },
      })
      localSymbols.push({ node, symbol, scope })
      if (scope.length === 0) {
        graph.addEdge({ type: 'DEFINES', from: fileNode.id, to: node.id, line: symbol.line })
      }
      if (scope.length > 0) {
        const owner = scopeNodes.get(scope[scope.length - 1])
        if (owner !== undefined) graph.addEdge({ type: 'DEFINES_METHOD', from: owner.id, to: node.id, line: symbol.line })
        else graph.addEdge({ type: 'DEFINES', from: fileNode.id, to: node.id, line: symbol.line })
      }
      if (symbol.kind === 'Class' || symbol.kind === 'Interface' || symbol.kind === 'Enum') {
        scopeNodes.set(symbol.name, node)
      }
    }
    report.symbols += localSymbols.length
    symbolsByFile.set(rel, localSymbols)
  }

  // --- manifests ------------------------------------------------------------------
  // A manifest declares what this project depends on, with versions. It runs
  // before imports so the import pass later merges into the declared node rather
  // than creating a second, version-less one (addNode keeps existing props).
  const aliases = []
  for (const [rel, extract] of extracts) {
    const manifest = extract.manifest
    if (manifest === null || typeof manifest !== 'object') continue
    const manifestFile = fileNodes.get(rel)
    if (manifestFile === undefined) continue
    for (const alias of Array.isArray(manifest.aliases) ? manifest.aliases : []) {
      if (alias === null || typeof alias !== 'object') continue
      if (typeof alias.pattern !== 'string' || !Array.isArray(alias.targets)) continue
      const targets = alias.targets.filter((target) => typeof target === 'string' && target !== '')
      if (targets.length === 0) continue
      aliases.push({
        pattern: alias.pattern,
        targets,
        baseUrl: typeof alias.baseUrl === 'string' ? alias.baseUrl : '.',
        dir: dirnamePosix(rel),
      })
    }
    for (const declared of Array.isArray(extract.manifestPackages) ? extract.manifestPackages : []) {
      const name = declared !== null && typeof declared === 'object' && typeof declared.name === 'string' ? declared.name : ''
      if (name === '') continue
      const qname = packageQName(project.id, name)
      const node = graph.addNode({
        id: nodeIdOf(project.id, 'Package', qname),
        label: 'Package',
        name,
        qname,
        file: '',
        props: {
          external: true,
          declared: true,
          version: String(declared.version ?? ''),
          manifest: typeof manifest.kind === 'string' ? manifest.kind : '',
        },
      })
      graph.addEdge({ type: 'IMPORTS', from: manifestFile.id, to: node.id, props: { declared: true } })
    }
  }

  // --- imports --------------------------------------------------------------------
  for (const [rel, extract] of extracts) {
    const fileNode = fileNodes.get(rel)
    if (fileNode === undefined) continue
    for (const record of extract.imports) {
      const specifier = String(record.specifier ?? '')
      if (specifier === '') continue
      if (isRelativeSpecifier(specifier)) {
        const target = resolveRelativeFile(fileNodes, lowerFileMap, rel, specifier)
        if (target !== undefined) {
          const type = record.kind === 'link' ? 'REFERENCES_FILE' : 'IMPORTS'
          graph.addEdge({ type, from: fileNode.id, to: fileNodes.get(target).id, line: record.line })
        } else {
          report.unresolvedImports.push({ file: rel, line: record.line, specifier })
        }
        continue
      }
      // A tsconfig `paths` alias (`@app/*` -> `src/*`) names a local file, so it
      // must resolve before the specifier is treated as an external package.
      const aliased = resolveAliasedFile(fileNodes, lowerFileMap, specifier, aliases)
      if (aliased !== undefined) {
        graph.addEdge({
          type: record.kind === 'link' ? 'REFERENCES_FILE' : 'IMPORTS',
          from: fileNode.id,
          to: fileNodes.get(aliased).id,
          line: record.line,
          props: { resolved: 'alias' },
        })
        continue
      }
      const packageNode = graph.addNode({
        id: nodeIdOf(project.id, 'Package', packageQName(project.id, specifier)),
        label: 'Package',
        name: specifier,
        qname: packageQName(project.id, specifier),
        file: '',
        props: { external: true, builtin: isBuiltinSpecifier(specifier) },
      })
      graph.addEdge({ type: 'IMPORTS', from: fileNode.id, to: packageNode.id, line: record.line })
    }
  }

  // --- calls ----------------------------------------------------------------------
  for (const [rel, extract] of extracts) {
    const localSymbols = symbolsByFile.get(rel) ?? []
    if (localSymbols.length === 0) continue
    const byName = new Map()
    for (const entry of localSymbols) {
      const list = byName.get(entry.symbol.name)
      if (list === undefined) byName.set(entry.symbol.name, [entry])
      else list.push(entry)
    }
    for (const call of extract.calls) {
      const owner = enclosingSymbol(
        localSymbols.map((entry) => ({ ...entry.symbol, node: entry.node })),
        call.line,
      )
      if (owner === undefined) continue
      let target = byName.get(call.name)?.[0]?.node
      if (target === undefined) target = resolveSymbolByName(graph, call.name)
      if (target === undefined) {
        report.unresolvedCalls.push({ file: rel, line: call.line, name: call.name })
        continue
      }
      if (target.id === owner.node.id) continue
      graph.addEdge({
        type: call.kind === 'construct' ? 'CALL_REFERENCE' : 'CALLS',
        from: owner.node.id,
        to: target.id,
        line: call.line,
        props: { resolved: 'name' },
      })
    }
  }

  // --- relations (heritage, JSX usage, decorators, raises) -------------------------
  // Extractors describe these by name; the resolver owns identity, so a relation
  // lands on the same node a call would have reached.
  for (const [rel, extract] of extracts) {
    const fileNode = fileNodes.get(rel)
    if (fileNode === undefined) continue
    const localSymbols = symbolsByFile.get(rel) ?? []
    if (!Array.isArray(extract.relations) || extract.relations.length === 0) continue
    for (const relation of extract.relations) {
      const type = typeof relation.type === 'string' ? relation.type : ''
      const target = typeof relation.target === 'string' ? relation.target : ''
      if (type === '' || target === '' || !EDGE_TYPES.includes(type)) continue
      const line = Number(relation.line) || 0
      // A relation may name its owner explicitly (a compose service, a Terraform
      // resource). Otherwise the enclosing declaration owns it, falling back to
      // the file node for statements outside any declaration.
      let from = localSymbols.find((entry) => entry.symbol.name === String(relation.from ?? ''))?.node
      if (from === undefined) {
        const owner = enclosingSymbol(
          localSymbols.map((entry) => ({ ...entry.symbol, node: entry.node })),
          line,
        )
        from = owner !== undefined ? owner.node : fileNode
      }
      let to = localSymbols.find((entry) => entry.symbol.name === target)?.node
      if (to === undefined) to = resolveSymbolByName(graph, target)
      // A script that happens to contain the word "Files" is not referring to a
      // markdown heading. The fallback pass only links to code declarations.
      if (to !== undefined && extract.mentionFallback === true && to.label === 'Section') to = undefined
      if (to === undefined || to.id === from.id) {
        // The generic fallback mentions every identifier it sees, so reporting
        // each miss would bury the real unresolved relations under noise.
        if (extract.mentionFallback !== true) report.unresolvedRelations.push({ file: rel, line, type, target })
        continue
      }
      graph.addEdge({ type, from: from.id, to: to.id, line })
      if (type === 'MENTIONS') report.mentions += 1
    }
  }

  graph.project = project
  report.unresolvedCalls = report.unresolvedCalls.slice(0, 500)
  report.unresolvedImports = report.unresolvedImports.slice(0, 500)
  report.unresolvedRelations = report.unresolvedRelations.slice(0, 500)
  return { graph, report }
}

/**
 * Resolve a bare name to a declaration.
 *
 * Containers (a Package named after an imported module, a File named after its
 * basename) share the namespace of real symbols, so a name like `Base` can be
 * both a class and a package. Only declarations count, and only when exactly
 * one declaration matches.
 */
function resolveSymbolByName(graph, name) {
  const CONTAINER_LABELS = new Set(['Project', 'Folder', 'File', 'Package'])
  const matches = graph.nodesNamed(name).filter((node) => !CONTAINER_LABELS.has(node.label))
  return matches.length === 1 ? matches[0] : undefined
}

/**
 * Resolve a path (already relative to the project root) to an indexed file,
 * trying the bare path, then every resolvable extension, then index files.
 */
function resolveFileBase(fileNodes, lowerFileMap, base) {
  if (base === '') return undefined
  const candidates = [base]
  for (const extension of RESOLVE_EXTENSIONS) candidates.push(`${base}${extension}`)
  for (const suffix of INDEX_EXTENSIONS) candidates.push(`${base}${suffix}`)
  for (const candidate of candidates) {
    if (fileNodes.has(candidate)) return candidate
    const lower = lowerFileMap.get(candidate.toLowerCase())
    if (lower !== undefined) return lower
  }
  return undefined
}

/** Try to resolve a relative import to an indexed file. */
function resolveRelativeFile(fileNodes, lowerFileMap, fromFile, specifier) {
  return resolveFileBase(fileNodes, lowerFileMap, joinPosix(dirnamePosix(fromFile), specifier))
}

/** Strip a `*` capture out of a specifier, or undefined when it does not fit. */
function aliasCapture(pattern, specifier) {
  const star = pattern.indexOf('*')
  if (star === -1) return specifier === pattern ? '' : undefined
  const prefix = pattern.slice(0, star)
  const suffix = pattern.slice(star + 1)
  if (!specifier.startsWith(prefix) || !specifier.endsWith(suffix)) return undefined
  if (specifier.length < prefix.length + suffix.length) return undefined
  return specifier.slice(prefix.length, specifier.length - suffix.length)
}

/**
 * Resolve a tsconfig-style path alias to an indexed file.
 *
 * `pathAliases` entries are `{ pattern, targets, baseUrl, dir }`, already
 * anchored at the directory of the manifest that declared them, so the same
 * `@app/*` mapping works from any file in the project.
 */
function resolveAliasedFile(fileNodes, lowerFileMap, specifier, pathAliases) {
  if (!Array.isArray(pathAliases) || pathAliases.length === 0) return undefined
  for (const alias of pathAliases) {
    const captured = aliasCapture(alias.pattern, specifier)
    if (captured === undefined) continue
    for (const target of alias.targets) {
      const substituted = target.includes('*') ? target.replace(/\*/g, captured) : (captured === '' ? target : `${target}/${captured}`)
      const base = joinPosix(alias.dir, joinPosix(alias.baseUrl, substituted))
      const found = resolveFileBase(fileNodes, lowerFileMap, base)
      if (found !== undefined) return found
    }
  }
  return undefined
}

