// ADR tab: the architecture decision record the graph cannot infer.

const ADR_FIELDS = [
  { key: 'title', label: 'Title', rows: 1, hint: 'One line: the decision, not the problem.' },
  { key: 'status', label: 'Status', rows: 1, hint: 'proposed · accepted · superseded' },
  { key: 'context', label: 'Context', rows: 4, hint: 'What forced a decision now.' },
  { key: 'decision', label: 'Decision', rows: 4, hint: 'What we chose, in the active voice.' },
  { key: 'consequences', label: 'Consequences', rows: 4, hint: 'What gets easier, what gets harder.' },
  { key: 'alternatives', label: 'Alternatives considered', rows: 3, hint: 'What lost, and why.' },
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
  if (loading) return h('div', { className: 'dsh-loom-body' },
    h(PageHead, { eyebrow: 'Why it is this way', title: 'ADR' }),
    h(StateBlock, { icon: 'book', title: 'Loading the record', hint: 'Reading adr.json beside the index.', action: h(Spinner, { label: 'Working' }) }),
  )
  if (error) return h('div', { className: 'dsh-loom-body' },
    h(PageHead, { eyebrow: 'Why it is this way', title: 'ADR' }),
    h('div', { className: 'dsh-loom-error' }, error.message),
  )
  const sections = draft || {}
  const filled = ADR_FIELDS.filter((field) => String(sections[field.key] || '').trim() !== '').length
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
    h(PageHead, {
      eyebrow: 'Why it is this way',
      title: 'Architecture decisions',
      meta: `${filled} of ${ADR_FIELDS.length} sections written · stored as adr.json beside the index`,
      actions: [h(Button, { key: 'save', primary: true, disabled: busy, onClick: save }, busy ? 'Saving' : 'Save record')],
    }),
    failure ? h('div', { className: 'dsh-loom-error' }, failure.message) : null,
    notice ? h('div', { className: 'dsh-loom-row' }, h(Icon, { name: 'check', size: 14 }), h('span', null, notice)) : null,
    h(Split, {
      children: [
        h(Section, { title: 'Decision record', meta: 'every save appends a history entry' },
          ...ADR_FIELDS.map((field) => h('div', { key: field.key, className: 'dsh-loom-field' },
            h('div', { className: 'dsh-loom-row' },
              h('span', { className: 'dsh-loom-label' }, field.label),
              h('span', { className: 'dsh-loom-spacer' }),
              h('span', { className: 'dsh-loom-muted' }, field.hint),
            ),
            field.rows === 1
              ? h('input', { className: 'dsh-loom-input', value: sections[field.key] || '', onChange: (event) => setDraft({ ...sections, [field.key]: event.target.value }) })
              : h('textarea', { className: 'dsh-loom-input', rows: field.rows, value: sections[field.key] || '', onChange: (event) => setDraft({ ...sections, [field.key]: event.target.value }) }),
          )),
        ),
      ],
      aside: [
        h('p', { className: 'dsh-loom-prose' }, 'The graph knows what calls what. This tab is for the reason the edge exists at all — it is never inferred from code.'),
        h(Section, { title: 'Recent history', meta: `${history.length}` },
          history.length === 0
            ? h('div', { className: 'dsh-loom-muted' }, 'No saves yet — the first one starts the history.')
            : h('div', { className: 'dsh-loom-list' },
              history.map((entry, index) => h('div', { key: index, className: 'dsh-loom-list-row' },
                h('div', { className: 'dsh-loom-row' },
                  h('span', { className: 'dsh-loom-muted' }, ago(entry.at)),
                  h('span', { className: 'dsh-loom-grow' }, (entry.sections || []).join(', ')),
                ),
                entry.note ? h('div', { className: 'dsh-loom-muted' }, entry.note) : null,
              )),
            ),
        ),
      ],
    }),
  )
}
