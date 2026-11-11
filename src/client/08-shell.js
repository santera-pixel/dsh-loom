// Loom client half - Shell: top-bar identity, project switcher, command palette,
// keyboard shortcuts, skeletons and the resizable inspector rail.
//
// The shell is deliberately thin: it reads the same store snapshot as the tabs
// and every control it adds has a real behavior. Nothing here invents colours;
// the palette and switcher use the same alias tokens as the rest of the
// panel.

/** sessionStorage read that never throws (private mode, jsdom, disabled storage). */
function readSession(key, fallback) {
  try {
    const raw = window.sessionStorage.getItem(key)
    const value = raw === null ? Number.NaN : Number(raw)
    return Number.isFinite(value) && value > 0 ? value : fallback
  } catch (error) {
    return fallback
  }
}

function writeSession(key, value) {
  try {
    window.sessionStorage.setItem(key, String(Math.round(value)))
  } catch (error) {
    // Storage can be denied; the width then simply lives for this mount.
  }
}

/** A skeleton placeholder for a list or detail pane (never a spinner). */
function Skeleton({ rows = 3, label = 'Loading', className }) {
  return h(
    'div',
    { className: cx('dsh-loom-skeleton', className), role: 'status', 'aria-label': label, 'aria-busy': 'true' },
    Array.from({ length: rows }, (_, index) =>
      h('span', {
        key: index,
        className: 'dsh-loom-skeleton-line',
        style: { width: `${94 - index * 11}%` },
      }),
    ),
  )
}

/** Thin progress bar for an in-flight index run. */
function RunProgress({ run }) {
  const total = Number(run.filesTotal) || 0
  const done = Number(run.filesDone) || 0
  const percent = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0
  const label = total > 0 ? `${count(done)}/${count(total)} files` : String(run.phase || 'indexing')
  return h(
    'span',
    { className: 'dsh-loom-runbar', title: `${run.phase || 'indexing'} — ${label}`, 'aria-label': `Indexing ${label}` },
    h('span', { className: 'dsh-loom-runbar-track' }, h('span', { className: 'dsh-loom-runbar-fill', style: { transform: `scaleX(${percent / 100})` } })),
    h('span', { className: 'dsh-loom-runbar-label mono' }, percent > 0 ? `${percent}%` : String(run.phase || '…')),
  )
}

/** The project the panel is currently showing, detail first. */
function currentProject(state) {
  if (state.detail !== null && state.detail !== undefined && state.detail.project !== undefined) return state.detail.project
  const projects = state.status !== null && Array.isArray(state.status.projects) ? state.status.projects : []
  const selected = activeProjectId(state)
  return projects.find((project) => project.id === selected) || null
}

/** Folding list of projects; a click loads that project's detail. */
function ProjectSwitcher({ state, store }) {
  const [open, setOpen] = React.useState(false)
  const projects = state.status !== null && Array.isArray(state.status.projects) ? state.status.projects : []
  const project = currentProject(state)
  React.useEffect(() => {
    if (!open) return undefined
    const onKey = (event) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      setOpen(false)
    }
    // Capture phase: close the menu before the shell sees Escape.
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [open])
  return h(
    'div',
    { className: 'dsh-loom-switcher' },
    h(
      'button',
      {
        type: 'button',
        className: 'dsh-loom-switcher-button',
        'aria-haspopup': 'listbox',
        'aria-expanded': open ? 'true' : 'false',
        title: project === null ? 'No project loaded' : `${project.name} — ${project.root}`,
        onClick: () => setOpen((value) => !value),
      },
      h(Icon, { name: 'folder', size: 13 }),
      h('span', { className: 'dsh-loom-switcher-name' }, project === null ? 'No project' : project.name),
      h(Icon, { name: 'chevron', size: 12, className: 'dsh-loom-switcher-chevron' }),
    ),
    open
      ? h(
          'div',
          { className: 'dsh-loom-switcher-menu', role: 'listbox', 'aria-label': 'Projects' },
          projects.length === 0
            ? h('div', { className: 'dsh-loom-switcher-empty' }, 'No projects yet — index one in Overview.')
            : projects.map((entry) =>
                h(
                  'button',
                  {
                    key: entry.id,
                    type: 'button',
                    role: 'option',
                    'aria-selected': project !== null && entry.id === project.id ? 'true' : 'false',
                    className: cx('dsh-loom-switcher-item', project !== null && entry.id === project.id && 'is-active'),
                    onClick: () => {
                      setOpen(false)
                      void store.selectProject(entry.id)
                    },
                  },
                  h('span', { className: 'dsh-loom-switcher-item-name' }, entry.name),
                  h('span', { className: 'dsh-loom-switcher-item-meta mono' }, `${count(entry.nodes)} nodes · ${ago(entry.lastIndexedAt)}`),
                ),
              ),
        )
      : null,
  )
}

/** Ctrl/Cmd+K palette over tabs, projects and the actions the shell owns. */
function CommandPalette({ open, onClose, state, store }) {
  const [query, setQuery] = React.useState('')
  const [index, setIndex] = React.useState(0)
  const inputRef = React.useRef(null)
  const restoreRef = React.useRef(null)
  const projects = state.status !== null && Array.isArray(state.status.projects) ? state.status.projects : []
  const items = React.useMemo(() => {
    const tabs = TABS.map((tab, order) => ({
      key: `tab:${tab.id}`,
      label: tab.label,
      hint: `Tab ${order + 1}`,
      icon: tab.icon,
      run: () => store.setTab(tab.id),
    }))
    const projectItems = projects.map((project) => ({
      key: `project:${project.id}`,
      label: project.name,
      hint: `${count(project.nodes)} nodes · ${ago(project.lastIndexedAt)}`,
      icon: 'folder',
      run: () => void store.selectProject(project.id),
    }))
    const actions = [
      { key: 'action:refresh', label: 'Refresh status', hint: 'reload projects and the selected run', icon: 'refresh', run: () => void store.refresh() },
      { key: 'action:index', label: 'Index a repository', hint: 'open the index form', icon: 'plus', run: () => store.setTab('overview') },
      { key: 'action:settings', label: 'Open settings', hint: 'excludes, limits, behaviour', icon: 'settings', run: () => store.setTab('settings') },
    ]
    return [...tabs, ...projectItems, ...actions]
  }, [projects, store])
  const needle = query.trim().toLowerCase()
  const filtered = needle === '' ? items : items.filter((item) => `${item.label} ${item.hint}`.toLowerCase().includes(needle))

  React.useEffect(() => {
    if (!open) return undefined
    restoreRef.current = document.activeElement
    setQuery('')
    setIndex(0)
    const handle = setTimeout(() => {
      if (inputRef.current !== null) inputRef.current.focus()
    }, 0)
    return () => clearTimeout(handle)
  }, [open])
  React.useEffect(() => {
    setIndex(0)
  }, [query])

  const close = () => {
    onClose()
    const previous = restoreRef.current
    const trigger = document.querySelector('[data-palette-trigger="true"]')
    const usable = previous !== null && previous !== undefined && previous !== document.body && previous.isConnected !== false && typeof previous.focus === 'function'
    const target = usable ? previous : trigger
    if (target !== null && target !== undefined && typeof target.focus === 'function') {
      try {
        target.focus()
      } catch (error) {
        // A closed panel can lose its focused node; nothing to restore then.
      }
    }
  }
  const choose = (item) => {
    close()
    item.run()
  }
  const onKeyDown = (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setIndex((value) => Math.min(filtered.length - 1, value + 1))
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      setIndex((value) => Math.max(0, value - 1))
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      const item = filtered[index]
      if (item !== undefined) choose(item)
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      close()
    }
  }

  if (!open) return null
  return h(
    'div',
    {
      className: 'dsh-loom-palette-scrim',
      onMouseDown: (event) => {
        if (event.target === event.currentTarget) close()
      },
    },
    h(
      'div',
      { className: 'dsh-loom-palette', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Command palette' },
      h('input', {
        ref: inputRef,
        className: 'dsh-loom-palette-input',
        placeholder: 'Jump to a tab, a project, or an action…',
        value: query,
        spellCheck: false,
        onChange: (event) => setQuery(event.target.value),
        onKeyDown,
        'aria-activedescendant': filtered[index] !== undefined ? `loom-palette-${index}` : undefined,
      }),
      h(
        'div',
        { className: 'dsh-loom-palette-list', role: 'listbox', 'aria-label': 'Commands' },
        filtered.length === 0
          ? h('div', { className: 'dsh-loom-palette-empty' }, 'Nothing matches that.')
          : filtered.map((item, position) =>
              h(
                'button',
                {
                  key: item.key,
                  id: `loom-palette-${position}`,
                  type: 'button',
                  role: 'option',
                  'aria-selected': position === index ? 'true' : 'false',
                  className: cx('dsh-loom-palette-item', position === index && 'is-active'),
                  onMouseEnter: () => setIndex(position),
                  onClick: () => choose(item),
                },
                h(Icon, { name: item.icon, size: 14 }),
                h('span', { className: 'dsh-loom-palette-label' }, item.label),
                h('span', { className: 'dsh-loom-palette-hint mono' }, item.hint),
              ),
            ),
      ),
      h('div', { className: 'dsh-loom-palette-foot' }, '↑ ↓ move · Enter open · Esc close'),
    ),
  )
}

/** Digit shortcuts (1-9) and the palette shortcut, both at the document level. */
function useShellKeys({ store, paletteOpen, setPaletteOpen }) {
  React.useEffect(() => {
    const onKey = (event) => {
      if ((event.ctrlKey || event.metaKey) && (event.key === 'k' || event.key === 'K')) {
        event.preventDefault()
        setPaletteOpen((value) => !value)
        return
      }
      if (paletteOpen) return
      const target = event.target
      const tag = target !== null && target !== undefined && typeof target.tagName === 'string' ? target.tagName : ''
      const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (target !== null && target !== undefined && target.isContentEditable === true)
      if (typing) return
      if (/^[1-9]$/.test(event.key)) {
        const tab = TABS[Number(event.key) - 1]
        if (tab === undefined) return
        event.preventDefault()
        store.setTab(tab.id)
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [store, paletteOpen, setPaletteOpen])
}

// Shell styles: identity block, switcher, palette, skeletons, run bar, rail.
const SHELL_CSS = `
.dsh-loom-header { gap: 10px; flex-wrap: nowrap; overflow: visible; position: relative; }
.dsh-loom-identity { display: flex; flex-direction: column; gap: 1px; min-width: 0; line-height: 1.2; }
.dsh-loom-identity-name { font-size: var(--loom-fs-body); font-weight: 600; color: var(--dsw-alias-label-primary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dsh-loom-identity-meta { font-size: var(--loom-fs-micro); color: var(--dsw-alias-label-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dsh-loom-identity-root { font-size: var(--loom-fs-micro); color: var(--dsw-alias-label-secondary); opacity: .8; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 420px; }
.dsh-loom-switcher { position: relative; display: inline-flex; }
.dsh-loom-switcher { position: relative; display: inline-flex; }
.dsh-loom-switcher-button { display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 999px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); font-size: var(--loom-fs-small); cursor: pointer; max-width: 240px; }
.dsh-loom-switcher-button:hover { border-color: var(--dsw-alias-border-l2); }
.dsh-loom-switcher-button:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.dsh-loom-switcher-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-loom-switcher-chevron { color: var(--dsw-alias-label-secondary); transform: rotate(90deg); }
.dsh-loom-switcher-menu { position: absolute; top: calc(100% + 6px); left: 0; z-index: 40; min-width: 280px; max-width: 360px; padding: 6px; border-radius: var(--loom-radius); border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-overlay); box-shadow: 0 16px 48px color-mix(in srgb, var(--dsw-alias-bg-base) 55%, transparent); display: flex; flex-direction: column; gap: 2px; }
.dsh-loom-switcher-empty { padding: 10px 12px; font-size: var(--loom-fs-small); color: var(--dsw-alias-label-secondary); }
.dsh-loom-switcher-item { display: flex; flex-direction: column; gap: 2px; text-align: left; padding: 7px 10px; border-radius: 6px; border: none; background: transparent; color: var(--dsw-alias-label-primary); cursor: pointer; }
.dsh-loom-switcher-item:hover, .dsh-loom-switcher-item.is-active { background: var(--dsw-alias-bg-layer-2); }
.dsh-loom-switcher-item:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: -2px; }
.dsh-loom-switcher-item-name { font-size: var(--loom-fs-small); font-weight: 600; }
.dsh-loom-switcher-item-meta { font-size: var(--loom-fs-micro); color: var(--dsw-alias-label-secondary); }
.dsh-loom-runbar { display: inline-flex; align-items: center; gap: 6px; }
.dsh-loom-runbar-track { display: inline-block; width: 84px; height: 4px; border-radius: 999px; background: var(--dsw-alias-bg-layer-2); overflow: hidden; }
.dsh-loom-runbar-fill { display: block; width: 100%; height: 100%; transform-origin: left center; background: var(--dsw-alias-brand-primary); transition: transform var(--loom-dur-fast) var(--loom-ease); }
.dsh-loom-runbar-label { font-size: var(--loom-fs-micro); color: var(--dsw-alias-label-secondary); }
.dsh-loom-palette-scrim { position: fixed; inset: 0; z-index: 60; background: color-mix(in srgb, var(--dsw-alias-bg-base) 68%, transparent); display: flex; justify-content: center; align-items: flex-start; }
.dsh-loom-palette { width: min(560px, 92vw); margin-top: 12vh; border-radius: var(--loom-radius); border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-overlay); box-shadow: 0 24px 64px color-mix(in srgb, var(--dsw-alias-bg-base) 60%, transparent); overflow: hidden; }
.dsh-loom-palette-input { width: 100%; box-sizing: border-box; padding: 12px 14px; border: none; border-bottom: 1px solid var(--dsw-alias-border-l1); background: transparent; color: var(--dsw-alias-label-primary); font-size: var(--loom-fs-body); outline: none; }
.dsh-loom-palette-list { max-height: 320px; overflow: auto; padding: 6px; display: flex; flex-direction: column; gap: 2px; }
.dsh-loom-palette-item { display: flex; align-items: center; gap: 10px; width: 100%; text-align: left; padding: 8px 10px; border-radius: 6px; border: none; background: transparent; color: var(--dsw-alias-label-primary); font-size: var(--loom-fs-small); cursor: pointer; }
.dsh-loom-palette-item.is-active { background: var(--dsw-alias-bg-layer-2); }
.dsh-loom-palette-item:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: -2px; }
.dsh-loom-palette-label { flex: 1 1 auto; }
.dsh-loom-palette-hint { font-size: var(--loom-fs-micro); color: var(--dsw-alias-label-secondary); }
.dsh-loom-palette-empty { padding: 14px; font-size: var(--loom-fs-small); color: var(--dsw-alias-label-secondary); }
.dsh-loom-palette-foot { padding: 8px 12px; border-top: 1px solid var(--dsw-alias-border-l1); font-size: var(--loom-fs-micro); color: var(--dsw-alias-label-secondary); }
.dsh-loom-skeleton { display: flex; flex-direction: column; gap: 8px; padding: 10px 0; }
.dsh-loom-skeleton-line { display: block; height: 10px; border-radius: 999px; background: var(--dsw-alias-bg-layer-2); opacity: .55; animation: dsh-loom-breathe 1.3s ease-in-out infinite; }
.dsh-loom-split-handle { display: flex; align-items: center; justify-content: center; cursor: col-resize; border-radius: 999px; background: transparent; }
.dsh-loom-split-handle:hover, .dsh-loom-split-handle:focus-visible { background: var(--dsw-alias-bg-layer-2); outline: none; }
.dsh-loom-split-grip { width: 2px; height: 28px; border-radius: 999px; background: var(--dsw-alias-border-l2); }
@keyframes dsh-loom-breathe { 0%, 100% { opacity: .4; } 50% { opacity: .85; } }
@media (prefers-reduced-motion: reduce) {
  .dsh-loom-skeleton-line { animation: none; }
}
@media (max-width: 860px) {
  .dsh-loom-split-handle { display: none; }
  .dsh-loom-identity-meta, .dsh-loom-identity-root { display: none; }
}
`
