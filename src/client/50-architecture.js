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
  if (loading) return h('div', { className: 'dsh-loom-body' }, h(Spinner, { label: 'Analysing' }))
  if (error) return h('div', { className: 'dsh-loom-body' }, h('div', { className: 'dsh-loom-error' }, error.message))
  if (!data) return h('div', { className: 'dsh-loom-body' }, h(Empty, { icon: 'layers', title: 'No architecture yet' }))
  // The route answers { project, architecture }; older builds answered flat.
  const architecture = data.architecture !== undefined ? data.architecture : data
  const languages = architecture.languages || []
  const packages = architecture.packages || []
  const routes = architecture.routes || []
  const hotspots = architecture.hotspots || []
  const clusters = architecture.clusters || []
  const entryPoints = architecture.entryPoints || []
  const counts = architecture.counts || { nodes: 0, edges: 0, files: 0, symbols: 0 }
  const languageMax = (languages[0] && languages[0].files) || 1
  const packageMax = (packages[0] && packages[0].files) || 1
  return h('div', { className: 'dsh-loom-body' },
    h('div', { className: 'dsh-loom-metrics' },
      h('div', null, h('b', null, count(counts.nodes)), h('span', { className: 'dsh-loom-muted' }, ' nodes')),
      h('div', null, h('b', null, count(counts.edges)), h('span', { className: 'dsh-loom-muted' }, ' edges')),
      h('div', null, h('b', null, count(counts.files)), h('span', { className: 'dsh-loom-muted' }, ' files')),
      h('div', null, h('b', null, count(counts.symbols)), h('span', { className: 'dsh-loom-muted' }, ' symbols')),
    ),
    h('div', { className: 'dsh-loom-label' }, 'Languages'),
    h('div', { className: 'dsh-loom-list' },
      languages.map((entry) => h('div', { key: entry.language, className: 'dsh-loom-list-row' },
        h('div', { className: 'dsh-loom-row' },
          h('span', { className: 'dsh-loom-card-name' }, entry.language),
          h('span', { className: 'dsh-loom-muted' }, `${entry.files} file(s) Â· ${entry.percent}%`),
        ),
        h(Bar, { value: entry.files, max: languageMax, tone: 'is-brand' }),
      )),
    ),
    h('div', { className: 'dsh-loom-label' }, 'Packages'),
    h('div', { className: 'dsh-loom-list' },
      packages.map((entry) => h('div', { key: entry.name, className: 'dsh-loom-list-row' },
        h('div', { className: 'dsh-loom-row' },
          h(Icon, { name: 'package' }),
          h('span', null, entry.name),
          h('span', { className: 'dsh-loom-muted' }, String(entry.files)),
        ),
        h(Bar, { value: entry.files, max: packageMax, tone: '' }),
      )),
    ),
    h('div', { className: 'dsh-loom-label' }, 'Hotspots'),
    h('div', { className: 'dsh-loom-list' },
      hotspots.map((entry) => h('div', { key: entry.qname, className: 'dsh-loom-list-row' },
        h('div', { className: 'dsh-loom-row' },
          h(Badge, { tone: entry.callers > 8 ? 'warn' : 'idle' }, String(entry.callers)),
          h('span', null, entry.name),
          h('span', { className: 'dsh-loom-muted' }, `${entry.file}:${entry.line}`),
        ),
      )),
    ),
    h('div', { className: 'dsh-loom-label' }, 'Clusters'),
    clusters.length === 0
      ? h('div', { className: 'dsh-loom-muted' }, 'No strongly connected component larger than one symbol.')
      : h('div', { className: 'dsh-loom-list' },
        clusters.map((cluster, index) => h('div', { key: index, className: 'dsh-loom-list-row' },
          h('div', { className: 'dsh-loom-row' },
            h(Badge, { tone: 'warn' }, `${cluster.size}`),
            h('span', null, cluster.label),
            h('span', { className: 'dsh-loom-muted' }, `${cluster.fileCount} file(s)`),
          ),
          h('div', { className: 'dsh-loom-muted' }, cluster.members.slice(0, 6).join(' Â· ')),
        )),
      ),
    h('div', { className: 'dsh-loom-label' }, 'Entry points'),
    h('div', { className: 'dsh-loom-chips' },
      entryPoints.slice(0, 30).map((entry) => h('span', { key: entry.qname, className: 'dsh-loom-chip' }, entry.name)),
    ),
    routes.length > 0 ? h('div', null,
      h('div', { className: 'dsh-loom-label' }, 'Routes'),
      h('div', { className: 'dsh-loom-list' },
        routes.map((route) => h('div', { key: route.qname ?? `${route.file}:${route.line}`, className: 'dsh-loom-list-row' },
          h('div', { className: 'dsh-loom-row' },
            h(Badge, { tone: 'ok' }, String(route.props && route.props.method ? route.props.method : 'HTTP')),
            h('span', null, route.name),
            h('span', { className: 'dsh-loom-muted' }, `${route.file}:${route.line}`),
          ),
        )),
      ),
    ) : null,
  )
}

