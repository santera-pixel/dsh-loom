// Loom client — the folder picker.
//
// Pasting a path asks the user to remember a string the filesystem already
// knows. The picker lists one folder at a time from the host's read-only
// listing route, so choosing a project is pointing at it: breadcrumbs to go
// back, a filter to narrow a wide folder, arrows to move, Enter to open.

const PICKER_LIST_ID = 'loom-picker-list'

// The picker's own rules live here rather than in the token sheet so the two
// can be edited without touching each other; 90-register.js appends this to the
// one stylesheet the plugin injects.
const PICKER_CSS = `
.loom-picker{display:flex;flex-direction:column;gap:6px;min-width:0}
.loom-picker-list{display:flex;flex-direction:column;gap:1px;max-height:196px;overflow:auto;scrollbar-width:thin;
  border:1px solid var(--line);border-radius:3px;padding:3px;background:rgba(255,255,255,.012)}
.loom-picker-row{width:100%;border:0;background:transparent;color:var(--ink);font:inherit;text-align:left;
  cursor:pointer;border-radius:2px;padding:4px 6px;min-width:0}
.loom-picker-row:hover{background:rgba(255,255,255,.04)}
.loom-picker-row.is-selected{background:rgba(255,255,255,.07);box-shadow:inset 2px 0 0 var(--accent,var(--cyan))}
.loom-picker-row:focus-visible{outline:2px solid var(--accent-hi);outline-offset:-2px}
.loom-crumb{border:0;background:transparent;color:var(--ink-2);font-family:var(--mono);font-size:10px;
  padding:1px 3px;border-radius:2px;cursor:pointer;max-width:190px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.loom-crumb:hover{color:var(--ink);background:rgba(255,255,255,.05)}
.loom-crumb.is-current{color:var(--ink);font-weight:600}
.loom-crumb:focus-visible{outline:2px solid var(--accent-hi);outline-offset:1px}
.loom-picker-recent{display:flex;flex-wrap:wrap;gap:3px}
.loom-picker-recent .loom-row{gap:0}
.loom-picker-recent button{border:1px solid var(--line);background:transparent;color:var(--ink-2);
  font-family:var(--mono);font-size:10px;padding:2px 5px;border-radius:2px;cursor:pointer;
  max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.loom-picker-recent button:hover{color:var(--ink);border-color:var(--line-2)}
.loom-picker-recent button:focus-visible{outline:2px solid var(--accent-hi);outline-offset:1px}
.loom-picker-recent .loom-picker-forget{border-left:0;border-radius:0 2px 2px 0;padding:2px 4px;color:var(--ink-3)}
.loom-picker-recent .loom-picker-forget:hover{color:var(--ink);background:rgba(255,255,255,.06)}
`

/**
 * Split a path into clickable crumbs.
 *
 * Windows roots keep their drive letter and separator (`D:\`), POSIX keeps a
 * leading `/`, and a UNC share keeps `\\server\share`, so every crumb is a path
 * the host will accept back.
 */
function pathSegments(path) {
  const value = String(path ?? '')
  if (value === '') return []
  const parts = value.split(/[\\/]+/).filter((part) => part !== '')
  const segments = []
  let prefix = ''
  let rest = parts
  if (/^[A-Za-z]:$/.test(parts[0] ?? '')) {
    prefix = `${parts[0]}\\`
    segments.push({ label: parts[0], path: prefix })
    rest = parts.slice(1)
  } else if (/^[\\/]{2}/.test(value) && parts.length >= 2) {
    prefix = `\\\\${parts[0]}\\${parts[1]}`
    segments.push({ label: `\\\\${parts[0]}\\${parts[1]}`, path: prefix })
    rest = parts.slice(2)
  } else if (value.startsWith('/')) {
    prefix = '/'
    segments.push({ label: '/', path: '/' })
  }
  for (const part of rest) {
    prefix = prefix === '' ? part : prefix.endsWith('\\') || prefix.endsWith('/') ? `${prefix}${part}` : `${prefix}/${part}`
    segments.push({ label: part, path: prefix })
  }
  return segments
}

/** How long typing settles before the host is asked to filter. */
const PICKER_FILTER_MS = 90

/**
 * Browse the filesystem and hand back one folder.
 *
 * `onChoose(path)` is the confirm: the caller inspects that folder before
 * anything is indexed, so picking a project never writes to the store.
 */
function FolderPicker({ store, onChoose, onCancel, initialPath }) {
  const [path, setPath] = React.useState(typeof initialPath === 'string' ? initialPath : '')
  const [filter, setFilter] = React.useState('')
  const [query, setQuery] = React.useState('')
  const [listing, setListing] = React.useState(null)
  const [loading, setLoading] = React.useState(true)
  const [active, setActive] = React.useState(-1)
  const [failure, setFailure] = React.useState('')
  const inputRef = React.useRef(null)
  const listRef = React.useRef(null)
  const ticket = React.useRef(0)

  // Typing settles before the request goes out; the host owns the filter so a
  // folder with more entries than one listing can hold is still searchable.
  React.useEffect(() => {
    const timer = setTimeout(() => setQuery(filter.trim()), PICKER_FILTER_MS)
    return () => clearTimeout(timer)
  }, [filter])

  React.useEffect(() => {
    const mine = ticket.current + 1
    ticket.current = mine
    let cancelled = false
    setLoading(true)
    setFailure('')
    store.browse(path, query).then((result) => {
      if (cancelled || ticket.current !== mine) return
      setLoading(false)
      setListing(result)
      setActive(-1)
      if (result.code !== 'ok') setFailure(result.reason || 'that folder could not be listed')
    })
    return () => {
      cancelled = true
    }
  }, [path, query, store])

  React.useEffect(() => {
    if (inputRef.current !== null && typeof inputRef.current.focus === 'function') inputRef.current.focus()
  }, [])

  // Keep the keyboard's row visible: Home/End and a long folder both move the
  // selection past the bottom of a 196px list.
  React.useEffect(() => {
    if (active < 0 || listRef.current === null) return
    const row = listRef.current.querySelector(`#${PICKER_LIST_ID}-${active}`)
    if (row !== null && typeof row.scrollIntoView === 'function') row.scrollIntoView({ block: 'nearest' })
  }, [active])

  const entries = listing !== null && Array.isArray(listing.entries) ? listing.entries : []
  const index = entries.length === 0 ? -1 : Math.min(active, entries.length - 1)
  const current = listing !== null && typeof listing.path === 'string' ? listing.path : ''
  const parent = listing !== null && typeof listing.parent === 'string' ? listing.parent : null
  const recents = Array.isArray(store.state.recentRoots) ? store.state.recentRoots : []
  const starts = listing !== null && Array.isArray(listing.roots) ? listing.roots : []
  const crumbs = pathSegments(current)
  const refused = failure !== ''
  // Hidden folders sort last, so on a repo root they sit below the fold while the
  // footer still counts them. Saying how many there are is what keeps "reachable"
  // true rather than theoretical: the count explains the gap between the rows on
  // screen and the total. It only claims "below" when they really are last, so
  // the line cannot describe an order the list is not in.
  const hiddenShown = entries.filter((entry) => entry.hidden === true).length
  const hiddenBelow = hiddenShown > 0 && entries.length > 0 && entries[entries.length - 1].hidden === true

  const open = (folder) => {
    if (folder === undefined || folder === null) return
    setFilter('')
    setQuery('')
    setPath(folder.path)
  }
  const up = () => {
    if (parent !== null) {
      setFilter('')
      setQuery('')
      setPath(parent)
    }
  }
  const choose = () => {
    if (current !== '' && !refused) onChoose(current)
  }

  const onKeyDown = (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      if (entries.length > 0) setActive(Math.min(index + 1, entries.length - 1))
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      if (entries.length > 0) setActive(Math.max(index - 1, 0))
      return
    }
    // A folder can hold hundreds of children; Home/End are the only way to the
    // ends of that list without holding an arrow key down.
    if (event.key === 'Home') {
      event.preventDefault()
      if (entries.length > 0) setActive(0)
      return
    }
    if (event.key === 'End') {
      event.preventDefault()
      if (entries.length > 0) setActive(entries.length - 1)
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      if (index >= 0) open(entries[index])
      else choose()
      return
    }
    if ((event.key === 'Backspace' || event.key === 'ArrowLeft') && filter === '') {
      event.preventDefault()
      up()
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      onCancel()
    }
  }

  const activeId = index >= 0 ? `${PICKER_LIST_ID}-${index}` : undefined

  return h(
    'div',
    { className: 'loom-picker', role: 'group', 'aria-label': 'Choose a project folder' },
    h(
      'div',
      { className: 'loom-path', 'aria-label': 'Folder path' },
      crumbs.length === 0
        ? h('span', { className: 'loom-muted' }, 'No folder chosen')
        : crumbs.map((crumb, position) =>
            h(
              'span',
              { key: crumb.path, className: 'loom-row', style: { gap: '2px' } },
              position > 0 ? h('span', { className: 'loom-muted', 'aria-hidden': 'true' }, '›') : null,
              h(
                'button',
                {
                  type: 'button',
                  className: cx('loom-crumb', position === crumbs.length - 1 && 'is-current'),
                  title: crumb.path,
                  onClick: () => open({ path: crumb.path }),
                },
                crumb.label,
              ),
            ),
          ),
    ),
    h('input', {
      ref: inputRef,
      className: 'loom-input',
      type: 'text',
      role: 'combobox',
      'aria-expanded': 'true',
      'aria-controls': PICKER_LIST_ID,
      'aria-autocomplete': 'list',
      'aria-activedescendant': activeId,
      'aria-label': current === '' ? 'Filter starting folders' : `Filter folders in ${current}`,
      placeholder: current === '' ? 'Filter starting folders…' : 'Type to filter folders…',
      value: filter,
      onChange: (event) => {
        setFilter(event.target.value)
        setActive(-1)
      },
      onKeyDown,
    }),
    // The listbox holds options and nothing else: a combobox whose listbox also
    // carries labels and buttons is not a listbox a screen reader can navigate.
    // Status, starting points and recents live outside it.
    h(
      'div',
      { className: 'loom-picker-list', id: PICKER_LIST_ID, ref: listRef, role: 'listbox', 'aria-label': current === '' ? 'Starting folders' : `Folders in ${current}` },
      !loading && !refused && entries.length > 0
        ? entries.map((entry, position) =>
            h(
              'div',
              {
                key: entry.path,
                id: `${PICKER_LIST_ID}-${position}`,
                className: cx('loom-line', 'loom-picker-row', position === index && 'is-selected'),
                role: 'option',
                'aria-selected': position === index ? 'true' : 'false',
                tabIndex: -1,
                title: entry.path,
                onClick: () => open(entry),
                onMouseEnter: () => setActive(position),
              },
              h(Icon, { name: 'folder', size: 13 }),
              h('span', { className: 'loom-trunc' }, entry.name),
              entry.hidden ? h('span', { className: 'loom-pill' }, 'hidden') : null,
            ),
          )
        : null,
    ),
    h(
      'div',
      { className: 'loom-col', style: { gap: '4px' }, 'aria-live': 'polite' },
      loading
        ? h('div', { className: 'loom-empty' }, h('b', null, 'Reading the folder…'), h('span', null, current === '' ? 'asking the host for a starting point' : current))
        : null,
      !loading && refused
        ? h(
            'div',
            { className: 'loom-empty', role: 'alert' },
            h('b', null, 'That folder could not be opened'),
            h('span', null, failure),
            // A refused folder reports no parent, so "up" is not available: the
            // way out is back to the starting points.
            parent !== null
              ? h(Button, { kind: 'ghost', onClick: up }, 'Go up one folder')
              : h(Button, { kind: 'ghost', onClick: () => open({ path: '' }) }, 'Start over'),
          )
        : null,
      !loading && !refused && current !== '' && entries.length === 0
        ? h(
            'div',
            { className: 'loom-empty' },
            h('b', null, filter.trim() === '' ? 'No subfolders here' : `No folder matches “${filter.trim()}”`),
            h('span', null, filter.trim() === '' ? (listing !== null && listing.reason !== '' ? listing.reason : 'this folder has no subfolders') : 'clear the filter to see every folder'),
          )
        : null,
      !loading && !refused && current === '' && starts.length > 0
        ? h(
            'div',
            { className: 'loom-col', style: { gap: '2px' } },
            h(Label, null, 'Start here'),
            starts.map((entry) =>
              h(
                'button',
                { key: entry.path, type: 'button', className: 'loom-line loom-picker-row', onClick: () => open(entry) },
                h(Icon, { name: 'folder', size: 13 }),
                h('span', { className: 'loom-trunc' }, entry.label),
                h('span', { className: 'loom-mono loom-muted loom-trunc', style: { marginLeft: 'auto', fontSize: '9px' } }, entry.path),
              ),
            ),
          )
        : null,
    ),
    recents.length > 0
      ? h(
          'div',
          { className: 'loom-col', style: { gap: '3px' } },
          h(Label, null, 'Recent'),
          h(
            'div',
            { className: 'loom-picker-recent' },
            recents.map((entry) =>
              h(
                'span',
                { key: entry, className: 'loom-row', style: { gap: '0' } },
                h('button', { type: 'button', title: entry, onClick: () => open({ path: entry }) }, entry),
                // A remembered folder can be deleted or renamed between sessions;
                // without this the chip is a dead end that only reports an error.
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'loom-picker-forget',
                    title: `Forget ${entry}`,
                    'aria-label': `Forget ${entry}`,
                    onClick: () => store.forgetRoot(entry),
                  },
                  '×',
                ),
              ),
            ),
          ),
        )
      : null,
    h(
      'div',
      { className: 'loom-row', style: { gap: '6px' } },
      h(Button, { kind: 'primary', onClick: choose, disabled: current === '' || loading || refused }, 'Use this folder'),
      h(Button, { kind: 'ghost', onClick: up, disabled: parent === null }, 'Up'),
      h(Button, { kind: 'ghost', onClick: onCancel }, 'Cancel'),
    ),
    current !== ''
      ? h(
          'div',
          { className: 'loom-hint-line' },
          filter.trim() === ''
            ? `${count(listing !== null ? listing.folders : 0)} folders · ${count(listing !== null ? listing.files : 0)} files here`
            : `${count(entries.length)} of ${count(listing !== null ? listing.total : 0)} folders match`,
          filter.trim() === '' && listing !== null && listing.truncated === true ? ` · showing the first ${count(entries.length)} of ${count(listing.total)}` : '',
          filter.trim() === '' && hiddenBelow ? ` · ${count(hiddenShown)} hidden below` : '',
          filter.trim() === '' && listing !== null && listing.skipped > 0 ? ` · ${count(listing.skipped)} link${listing.skipped === 1 ? '' : 's'} skipped` : '',
          listing !== null && Array.isArray(listing.markers) && listing.markers.length > 0 ? ` · looks like a project (${listing.markers.slice(0, 3).join(', ')})` : '',
        )
      : null,
  )
}
