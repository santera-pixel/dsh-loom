// ADR tab: the architecture decision record the graph cannot infer.

const ADR_FIELDS = [
  { key: 'title', label: 'Title', rows: 1 },
  { key: 'status', label: 'Status', rows: 1 },
  { key: 'context', label: 'Context', rows: 4 },
  { key: 'decision', label: 'Decision', rows: 4 },
  { key: 'consequences', label: 'Consequences', rows: 4 },
  { key: 'alternatives', label: 'Alternatives considered', rows: 3 },
]

function AdrView({ store, state }) {
  const projectId = activeProjectId(state)
  const { data, error, loading } = useAsync(
    () => (projectId === '' ? Promise.resolve(undefined) : fetchAdr(projectId)),
    [projectId],
  )
  const [draft, setDraft] = React.useState(undefined)
  const [busy, setBusy] = React.useState(false)
  const [notice, setNotice] = React.useState(undefined)
  const [failure, setFailure] = React.useState(undefined)
  React.useEffect(() => {
    if (data) setDraft({ ...(data.adr && data.adr.sections ? data.adr.sections : {}) })
  }, [data])
  if (loading) return h('div', { className: 'dsh-loom-body' }, h(Spinner, { label: 'Loading record' }))
  if (error) return h('div', { className: 'dsh-loom-body' }, h('div', { className: 'dsh-loom-error' }, error.message))
  const sections = draft || {}
  const save = async () => {
    setBusy(true)
    setFailure(undefined)
    try {
      const result = await saveAdr(projectId, sections)
      setNotice(result.changed && result.changed.length > 0 ? `Saved ${result.changed.join(', ')}` : 'No changes to save')
    } catch (errorInner) {
      setFailure(errorInner)
    } finally {
      setBusy(false)
    }
  }
  const history = data && data.adr && Array.isArray(data.adr.history) ? data.adr.history.slice(-5).reverse() : []
  return h('div', { className: 'dsh-loom-body' },
    h('div', { className: 'dsh-loom-muted' }, 'Stored beside the index as adr.json; every save appends a history entry.'),
    ...ADR_FIELDS.map((field) => h('div', { key: field.key, className: 'dsh-loom-field' },
      h('div', { className: 'dsh-loom-label' }, field.label),
      field.rows === 1
        ? h('input', { className: 'dsh-loom-input', value: sections[field.key] || '', onChange: (event) => setDraft({ ...sections, [field.key]: event.target.value }) })
        : h('textarea', { className: 'dsh-loom-input', rows: field.rows, value: sections[field.key] || '', onChange: (event) => setDraft({ ...sections, [field.key]: event.target.value }) }),
    )),
    h('div', { className: 'dsh-loom-form' },
      h(Button, { primary: true, disabled: busy, onClick: save }, busy ? 'Saving' : 'Save record'),
    ),
    failure ? h('div', { className: 'dsh-loom-error' }, failure.message) : null,
    notice ? h('div', { className: 'dsh-loom-muted' }, notice) : null,
    history.length > 0 ? h('div', null,
      h('div', { className: 'dsh-loom-sep' }),
      h('div', { className: 'dsh-loom-label' }, 'Recent history'),
      h('div', { className: 'dsh-loom-list' }, history.map((entry, index) => h('div', { key: index, className: 'dsh-loom-list-row' },
        h('div', { className: 'dsh-loom-row' },
          h('span', { className: 'dsh-loom-muted' }, ago(entry.at)),
          h('span', null, (entry.sections || []).join(', ')),
          entry.note ? h('span', { className: 'dsh-loom-muted' }, entry.note) : null,
        ),
      ))),
    ) : null,
  )
}
