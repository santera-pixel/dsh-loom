// Loom client — boot: React access, API helper, formatting, icons.
//
// The bundle is one module built from src/client/*.js. React arrives through the
// module factory's `require`, so nothing here imports from the shell.

const PLUGIN_ID = 'dsh-loom'
const PANEL_ID = 'dsh-loom'
const PANEL_ORDER = 13
const ROUTE_BASE = '/dsh-loom'

const React = require('react')
const h = React.createElement
const cx = (...values) => values.filter(Boolean).join(' ')

async function api(path, options = {}) {
  const init = { method: options.method || 'GET', headers: {} }
  if (options.body !== undefined) {
    init.headers['content-type'] = 'application/json'
    init.body = JSON.stringify(options.body)
  }
  const response = await fetch(ROUTE_BASE + path, init)
  const text = await response.text()
  let payload = null
  try {
    payload = text === '' ? null : JSON.parse(text)
  } catch {
    throw new Error(`${path}: response was not JSON (HTTP ${response.status})`)
  }
  if (!response.ok) {
    const error = new Error(payload && typeof payload.error === 'string' ? payload.error : `HTTP ${response.status}`)
    error.status = response.status
    error.code = payload && payload.code ? payload.code : null
    throw error
  }
  return payload
}

const count = (value) => String(Math.trunc(Number(value) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')

function ago(stamp) {
  const ms = Number(stamp) || 0
  if (ms === 0) return 'never'
  const seconds = Math.max(0, Math.round((Date.now() - ms) / 1000))
  if (seconds < 45) return 'just now'
  if (seconds < 3600) return `${Math.round(seconds / 60)}m ago`
  if (seconds < 86400) return `${Math.round(seconds / 3600)}h ago`
  return `${Math.round(seconds / 86400)}d ago`
}

function bytes(value) {
  const size = Number(value) || 0
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  if (size < 1024 * 1024 * 1024) return `${(size / 1024 / 1024).toFixed(1)} MB`
  return `${(size / 1024 / 1024 / 1024).toFixed(2)} GB`
}

/** 24px line icons, stroke-only, drawn on currentColor. */
const ICON_PATHS = {
  loom: ['M4 7h16', 'M4 12h16', 'M4 17h16', 'M8 4v16', 'M16 4v16'],
  graph: ['M5 6a2 2 0 1 0 0.01 0', 'M19 8a2 2 0 1 0 0.01 0', 'M12 18a2 2 0 1 0 0.01 0', 'M6.6 7.4 11 16', 'M17.4 9.1 13 16.4'],
  search: ['M11 4a7 7 0 1 0 0.01 0', 'M20 20l-4-4'],
  route: ['M4 18h6a4 4 0 0 0 4-4V8', 'M18 4l0 0', 'M14 8l4-4 4 4'],
  tree: ['M5 4v16', 'M5 8h6', 'M5 14h6', 'M11 6v4', 'M11 12v4'],
  book: ['M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z', 'M8 4v16'],
  settings: ['M12 9a3 3 0 1 0 0.01 0', 'M19 12a7 7 0 0 0-.14-1.4l2-1.5-2-3.4-2.3 1a7 7 0 0 0-2.4-1.4L14 2h-4l-.2 2.6a7 7 0 0 0-2.4 1.4l-2.3-1-2 3.4 2 1.5A7 7 0 0 0 5 12'],
  plus: ['M12 5v14', 'M5 12h14'],
  refresh: ['M20 12a8 8 0 1 1-2.4-5.7', 'M20 4v5h-5'],
  trash: ['M4 7h16', 'M9 7V4h6v3', 'M6 7l1 13h10l1-13'],
  close: ['M6 6l12 12', 'M18 6L6 18'],
  play: ['M7 4l12 8-12 8z'],
  check: ['M4 12l5 5L20 6'],
  warning: ['M12 3l9 17H3z', 'M12 9v5', 'M12 17h0.01'],
  folder: ['M3 6h6l2 2h10v11H3z'],
  file: ['M6 3h8l4 4v14H6z', 'M14 3v5h5'],
  package: ['M3 8l9-5 9 5v9l-9 5-9-5z', 'M3 8l9 5 9-5', 'M12 13v9'],
  layers: ['M12 3l9 5-9 5-9-5z', 'M3 13l9 5 9-5'],
  stop: ['M6 6h12v12H6z'],
  external: ['M14 4h6v6', 'M20 4l-9 9', 'M18 14v5H5V6h5'],
}

function Icon({ name, size, className }) {
  const paths = ICON_PATHS[name] || ICON_PATHS.graph
  const dimension = size || 16
  return h(
    'svg',
    {
      className: cx('loom-icon', className),
      width: dimension,
      height: dimension,
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: 1.6,
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
      'aria-hidden': 'true',
      focusable: 'false',
    },
    paths.map((d, index) => h('path', { key: index, d })),
  )
}

function Button({ children, onClick, kind, icon, disabled, title, type }) {
  return h(
    'button',
    {
      type: type || 'button',
      className: cx('loom-btn', kind && `is-${kind}`),
      onClick,
      disabled: disabled === true,
      title,
    },
    icon ? h(Icon, { name: icon, size: 13 }) : null,
    h('span', null, children),
  )
}

/** Micro label: uppercase, wide tracking, secondary. */
function Label({ children }) {
  return h('span', { className: 'loom-label' }, children)
}

function Dot({ tone }) {
  return h('span', { className: cx('loom-dot', tone && `is-${tone}`) })
}

// The host's native folder chooser. The slot system mounts the panel without
// props, so apply(ctx) parks the service here instead of threading it through
// every component between the root and the rail.
//
// pickDirectory() is the only way to get an absolute path out of a folder
// dialog: the browser's showDirectoryPicker() hands back a handle, never a
// path, which is why the panel grew its own listing in the first place.
//
// The service is resolved on every call rather than cached at apply() time: a
// host may compose uiWorkspace after the panel mounts, and a cached null would
// then keep Browse on the fallback listing for the life of the page.
let NATIVE_PICKER = null
let NATIVE_CONTEXT = null

/**
 * Hand the plugin context (or null) to the panel; the service is read lazily.
 *
 * Returns a restore function, because the holder is module-level: two panels on
 * one page (the suite mounts two) must not leave the survivor pointing at the
 * context that was disposed last.
 */
function setNativePicker(context) {
  const previous = NATIVE_CONTEXT
  NATIVE_CONTEXT = context !== null && typeof context === 'object' && typeof context.get === 'function' ? context : null
  NATIVE_PICKER = null
  return () => {
    NATIVE_CONTEXT = previous
    NATIVE_PICKER = null
  }
}

/** The uiWorkspace service, or null when this host composes none. */
function nativePickerService() {
  if (NATIVE_PICKER !== null) return NATIVE_PICKER
  if (NATIVE_CONTEXT === null) return null
  let service = null
  try {
    service = NATIVE_CONTEXT.get('uiWorkspace')
  } catch (error) {
    return null
  }
  if (service === null || typeof service !== 'object' || typeof service.pickDirectory !== 'function') return null
  NATIVE_PICKER = service
  return service
}

/** Is the OS folder dialog available in this host? */
function hasNativePicker() {
  return nativePickerService() !== null
}

/**
 * Open the OS folder dialog.
 *
 * Resolves to `{ ok: true, path }`, `{ ok: false, reason: 'cancelled' }` when
 * the reader closed it, `{ ok: false, reason: 'unavailable' }` when the host
 * has no chooser, or `{ ok: false, reason: 'failed', error }`. The caller says
 * which of those happened; none of them is silent.
 */
async function pickNativeFolder() {
  const service = nativePickerService()
  if (service === null) return { ok: false, reason: 'unavailable' }
  try {
    const chosen = await service.pickDirectory()
    if (typeof chosen !== 'string' || chosen.trim() === '') return { ok: false, reason: 'cancelled' }
    return { ok: true, path: chosen }
  } catch (error) {
    return { ok: false, reason: 'failed', error: error && error.message ? error.message : String(error) }
  }
}
