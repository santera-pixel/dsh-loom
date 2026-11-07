// Architecture tab: the shape of the codebase, not the details of it.

function Bar({ value, max, tone }) {
  const width = max > 0 ? Math.max(2, Math.round((value / max) * 100)) : 0
  return h('div', { className: 'dsh-loom-bar' }, h('div', { className: cx('dsh-loom-bar-fill', tone), style: { width: `${width}%` } }))
}

function ArchitectureView({ store, state }) {
  const projectId = activeProjectId(state)
  const { data, error, loading } = useAsync(
    () => (projectId === '' ? Promise.resolve(undefined) : fetchArchitecture(projectId)),
    [projectId],
  )
  if (loading) return h('div', { className: 'dsh-loom-body' },
    h(PageHead, { eyebrow: 'The shape', title: 'Architecture' }),
    h(StateBlock, { icon: 'layers', title: 'Analysing the graph', hint: 'Grouping packages, ranks and strongly connected components.', action: h(Spinner, { label: 'Working' }) }),
  )
  if (error) return h('div', { className: 'dsh-loom-body' },
    h(PageHead, { eyebrow: 'The shape', title: 'Architecture' }),
    h('div', { className: 'dsh-loom-error' }, error.message),
  )
  // The route answers { project, architecture }; older builds answered flat.
  const architecture = data && data.architecture !== undefined ? data.architecture : data
  if (!architecture) {
    return h('div', { className: 'dsh-loom-body' },
      h(PageHead, { eyebrow: 'The shape', title: 'Architecture' }),
      h(StateBlock, { icon: 'layers', title: 'No architecture yet', hint: 'Index a repository first — this view is computed from the stored graph.' }),
    )
  }
  const languages = architecture.languages || []
  const packages = architecture.packages || []
  const routes = architecture.routes || []
  const hotspots = architecture.hotspots || []
  const clusters = architecture.clusters || []
  const entryPoints = architecture.entryPoints || []
  const counts = architecture.counts || { nodes: 0, edges: 0, files: 0, symbols: 0 }
  const languageMax = (languages[0] && languages[0].files) || 1
  const packageMax = (packages[0] && packages[0].files) || 1
  const topLanguage = languages[0] ? `${languages[0].language} ${Math.round(languages[0].percent || 0)}%` : 'no languages detected'
  return h('div', { className: 'dsh-loom-body' },
    h(PageHead, {
      eyebrow: 'The shape',
      title: 'Architecture',
      meta: `${topLanguage} · ${entryPoints.length} entry point(s) · ${clusters.length} cluster(s)`,
    }),
    h(StatGrid, {
      stats: [
        { label: 'Nodes', value: count(counts.nodes) },
        { label: 'Edges', value: count(counts.edges) },
        { label: 'Files', value: count(counts.files) },
        { label: 'Symbols', value: count(counts.symbols) },
      ],
    }),
    h(Split, {
      children: [
        h(Section, { title: 'Languages', meta: `${languages.length}` },
          languages.length === 0
            ? h('div', { className: 'dsh-loom-muted' }, 'No languages detected in the indexed files.')
            : h('div', { className: 'dsh-loom-list' },
              languages.map((entry) => h('div', { key: entry.language, className: 'dsh-loom-list-row dsh-loom-arch-row' },
                h('div', { className: 'dsh-loom-row' },
                  h('span', { className: 'dsh-loom-card-name' }, entry.language),
                  h('span', { className: 'dsh-loom-muted' }, `${entry.files} file(s) · ${entry.percent}%`),
                ),
                h(Bar, { value: entry.files, max: languageMax, tone: 'is-brand' }),
              )),
            ),
        ),
        h(Section, { title: 'Packages', meta: `${packages.length}` },
          packages.length === 0
            ? h('div', { className: 'dsh-loom-muted' }, 'No package boundaries found (no manifest at the root).')
            : h('div', { className: 'dsh-loom-list' },
              packages.map((entry) => h('div', { key: entry.name, className: 'dsh-loom-list-row dsh-loom-arch-row' },
                h('div', { className: 'dsh-loom-row' },
                  h(Icon, { name: 'package' }),
                  h('span', null, entry.name),
                  h('span', { className: 'dsh-loom-muted' }, String(entry.files)),
                ),
                h(Bar, { value: entry.files, max: packageMax, tone: '' }),
              )),
            ),
        ),
        h(Section, { title: 'Hotspots', meta: 'most callers first' },
          hotspots.length === 0
            ? h('div', { className: 'dsh-loom-muted' }, 'No symbol is called from more than one place.')
            : h('div', { className: 'dsh-loom-list' },
              hotspots.map((entry) => h('div', { key: entry.qname, className: 'dsh-loom-list-row' },
                h('div', { className: 'dsh-loom-row' },
                  h(Badge, { tone: entry.callers > 8 ? 'warn' : 'idle' }, String(entry.callers)),
                  h('span', null, entry.name),
                  h('span', { className: 'dsh-loom-muted' }, `${entry.file}:${entry.line}`),
                ),
              )),
            ),
        ),
        h(Section, { title: 'Clusters', meta: 'strongly connected components' },
          clusters.length === 0
            ? h('div', { className: 'dsh-loom-muted' }, 'No strongly connected component larger than one symbol.')
            : h('div', { className: 'dsh-loom-list' },
              clusters.map((cluster, index) => h('div', { key: index, className: 'dsh-loom-list-row' },
                h('div', { className: 'dsh-loom-row' },
                  h(Badge, { tone: 'warn' }, `${cluster.size}`),
                  h('span', null, cluster.label),
                  h('span', { className: 'dsh-loom-muted' }, `${cluster.fileCount} file(s)`),
                ),
                h('div', { className: 'dsh-loom-muted' }, cluster.members.slice(0, 6).join(' · ')),
              )),
            ),
        ),
        routes.length > 0
          ? h(Section, { title: 'Routes', meta: `${routes.length}` },
            h('div', { className: 'dsh-loom-list' },
              routes.map((route) => h('div', { key: route.qname ?? `${route.file}:${route.line}`, className: 'dsh-loom-list-row' },
                h('div', { className: 'dsh-loom-row' },
                  h(Badge, { tone: 'ok' }, String(route.props && route.props.method ? route.props.method : 'HTTP')),
                  h('span', null, route.name),
                  h('span', { className: 'dsh-loom-muted' }, `${route.file}:${route.line}`),
                ),
              )),
            ),
          )
          : null,
      ],
      aside: [
        h(Section, { title: 'Entry points', meta: `${entryPoints.length}` },
          entryPoints.length === 0
            ? h('div', { className: 'dsh-loom-muted' }, 'Nothing looks like an entry point yet.')
            : h('div', { className: 'dsh-loom-chips' },
              entryPoints.slice(0, 30).map((entry) => h('span', { key: entry.qname, className: 'dsh-loom-chip' }, entry.name)),
            ),
        ),
        h(Section, { title: 'Routes', meta: routes.length === 0 ? 'none' : `${routes.length}` },
          routes.length === 0
            ? h('div', { className: 'dsh-loom-muted' }, 'No HTTP routes detected.')
            : h('div', { className: 'dsh-loom-stack' },
              routes.slice(0, 12).map((route) => h('div', { key: route.qname ?? `${route.file}:${route.line}`, className: 'dsh-loom-row' },
                h(Badge, { tone: 'ok' }, String(route.props && route.props.method ? route.props.method : 'HTTP')),
                h('span', { className: 'dsh-loom-grow' }, route.name),
              )),
            ),
        ),
      ],
    }),
  )
}
