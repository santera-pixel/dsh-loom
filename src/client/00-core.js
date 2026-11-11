// Loom client half, boot: React access, API helper, icons, design tokens, CSS.
//
// The browser bundle is a single module built from src/client/*.js. It never
// imports from the shell: React arrives through the module factory's `require`,
// and every colour comes from the harness theme tokens so light and dark both
// work without a second stylesheet.

const PLUGIN_ID = 'dsh-loom'
const PANEL_ID = 'dsh-loom'
const PANEL_ORDER = 13
const ROUTE_BASE = '/dsh-loom'

const React = require('react')
const h = React.createElement

/** Class join that drops falsy entries. */
const cx = (...values) => values.filter(Boolean).join(' ')

/** Same-origin JSON call against the plugin's own routes. */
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
    const message = payload && typeof payload.error === 'string' ? payload.error : `HTTP ${response.status}`
    const error = new Error(message)
    error.status = response.status
    error.code = payload && payload.code ? payload.code : null
    throw error
  }
  return payload
}

/** Numbers with thousands separators. */
function count(value) {
  return String(Math.trunc(Number(value) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

/** Relative time ("3m ago"). */
function ago(timestamp) {
  if (!timestamp || typeof timestamp !== 'number') return 'never'
  const delta = Math.max(0, Date.now() - timestamp)
  if (delta < 60_000) return 'just now'
  if (delta < 3_600_000) return `${Math.round(delta / 60_000)}m ago`
  if (delta < 86_400_000) return `${Math.round(delta / 3_600_000)}h ago`
  return `${Math.round(delta / 86_400_000)}d ago`
}

/** Human byte size. */
function bytes(value) {
  const size = Number(value) || 0
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  return `${(size / (1024 * 1024)).toFixed(1)} MB`
}

/** One-stroke icon set on a 24×24 grid. */
const ICONS = {
  loom: 'M6 3.5v17M12 3.5v17M18 3.5v17M3.5 8.5h17M3.5 15.5h17',
  search: 'M10.8 17.6a6.8 6.8 0 1 0 0-13.6 6.8 6.8 0 0 0 0 13.6zM15.8 15.8L21 21',
  graph: 'M6 4.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM18 8.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM10 16.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM8.2 9.4l7.6 1.8M15.4 13.2l-3.6 2.3',
  layers: 'M12 3.5l8.5 4.5-8.5 4.5L3.5 8zM3.5 12.5L12 17l8.5-4.5M3.5 16.5L12 21l8.5-4.5',
  tree: 'M5 4.5h6v4H5zM13 9.5h6v4h-6zM13 14.5h6v5h-6zM8 8.5v3h5v1h0M8 11.5v5h5',
  route: 'M5 19.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM19 8.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM7 15.5c4 0 4-7 8-7M13 8.5h4',
  book: 'M4 5.5A2.5 2.5 0 0 1 6.5 3H19v15H6.5A2.5 2.5 0 0 0 4 20.5zM4 20.5A2.5 2.5 0 0 1 6.5 18H19v3H6.5M8 7.5h7M8 11h5',
  settings: 'M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4zM19.4 13.5a7.6 7.6 0 0 0 0-3l1.8-1.3-1.8-3.2-2.2.8a7.4 7.4 0 0 0-2.6-1.5L14.2 3H9.8l-.4 2.3a7.4 7.4 0 0 0-2.6 1.5l-2.2-.8L2.8 9.2l1.8 1.3a7.6 7.6 0 0 0 0 3L2.8 14.8l1.8 3.2 2.2-.8a7.4 7.4 0 0 0 2.6 1.5l.4 2.3h4.4l.4-2.3a7.4 7.4 0 0 0 2.6-1.5l2.2.8 1.8-3.2z',
  refresh: 'M20 12a8 8 0 1 1-2.4-5.7M20 4.5V10h-5.5',
  play: 'M8 5.5l10 6.5-10 6.5z',
  stop: 'M7 7h10v10H7z',
  trash: 'M4.5 7h15M9.5 7V4.5h5V7M6.5 7l.9 13.5h9.2L17.5 7M10 11v6M14 11v6',
  warning: 'M12 4.5l8.5 15h-17zM12 10v4.5M12 17h.01',
  check: 'M5 12.5l4.5 4.5L19 7',
  plus: 'M12 5v14M5 12h14',
  close: 'M6 6l12 12M18 6L6 18',
  chevron: 'M9 6l6 6-6 6',
  folder: 'M3 8V6.5A1.5 1.5 0 0 1 4.5 5H9l2 2.5h8A1.5 1.5 0 0 1 20.5 9v8.5A1.5 1.5 0 0 1 19 19H4.5A1.5 1.5 0 0 1 3 17.5z',
  file: 'M6.5 3h7L19 8.5V21H6.5zM13 3v6h6',
  package: 'M12 3.2l8 4.3v9L12 20.8 4 16.5v-9zM4 7.5l8 4.3 8-4.3M12 11.8V20.8',
}

/** Icon wrapper; `name` falls back to the loom mark. */
function Icon({ name = 'loom', size = 16, className }) {
  const path = ICONS[name] || ICONS.loom
  const dimension = typeof size === 'number' && size > 0 ? size : 16
  return h(
    'svg',
    {
      width: dimension,
      height: dimension,
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: 1.7,
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
      'aria-hidden': 'true',
      focusable: 'false',
      className,
    },
    h('path', { d: path }),
  )
}

/** Small text button. */
function Button({ children, onClick, primary, danger, disabled, icon, title, ...rest }) {
  return h(
    'button',
    {
      type: 'button',
      className: cx('dsh-loom-btn', primary && 'is-primary', danger && 'is-danger'),
      onClick,
      disabled: disabled === true,
      title,
      ...rest,
    },
    icon ? h(Icon, { name: icon, size: 14 }) : null,
    h('span', null, children),
  )
}

/** Tiny status pill. */
function Badge({ tone = 'idle', children }) {
  return h('span', { className: `dsh-loom-badge is-${tone}` }, children)
}

/** Spinner. */
function Spinner({ label }) {
  return h(
    'span',
    { className: 'dsh-loom-spinner', role: 'status' },
    h('span', { className: 'dsh-loom-spinner-dot' }),
    label ? h('span', { className: 'dsh-loom-muted' }, label) : null,
  )
}

/** Empty state block. */
function Empty({ icon = 'loom', title, hint, action }) {
  return h(
    'div',
    { className: 'dsh-loom-empty' },
    h(Icon, { name: icon, size: 22, className: 'dsh-loom-empty-icon' }),
    h('div', { className: 'dsh-loom-empty-title' }, title),
    hint ? h('div', { className: 'dsh-loom-empty-hint' }, hint) : null,
    action ?? null,
  )
}

/** Subscribe a component to the store snapshot. */
function useStore(store) {
  const [snapshot, setSnapshot] = React.useState(store.state)
  React.useEffect(() => store.subscribe(setSnapshot), [store])
  return snapshot
}

/** Stylesheet, injected once at mount. Theme tokens only. */
const BASE_CSS = `
.dsh-loom-panel{height:100%;min-height:0;display:flex;flex-direction:column;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-size:13px;line-height:1.45}
.dsh-loom-header{display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);flex:0 0 auto}
.dsh-loom-title{display:flex;align-items:center;gap:7px;font-weight:600;letter-spacing:.01em}
.dsh-loom-title svg{color:var(--dsw-alias-brand-primary)}
.dsh-loom-spacer{flex:1 1 auto}
.dsh-loom-muted{color:var(--dsw-alias-label-secondary);font-size:12px}
.dsh-loom-btn{display:inline-flex;align-items:center;gap:6px;padding:5px 10px;border-radius:6px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;cursor:pointer}
.dsh-loom-btn:hover:not(:disabled){border-color:var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-overlay)}
.dsh-loom-btn:disabled{opacity:.5;cursor:not-allowed}
.dsh-loom-btn.is-primary{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary)}
.dsh-loom-btn.is-danger{border-color:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary)}
.dsh-loom-badge{display:inline-flex;align-items:center;gap:4px;padding:1px 7px;border-radius:999px;font-size:11px;border:1px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-2)}
.dsh-loom-badge.is-ok{color:var(--dsw-alias-state-success-primary);border-color:var(--dsw-alias-state-success-primary)}
.dsh-loom-badge.is-warn{color:var(--dsw-alias-state-warn-primary);border-color:var(--dsw-alias-state-warn-primary)}
.dsh-loom-badge.is-error{color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary)}
.dsh-loom-badge.is-busy{color:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary)}
.dsh-loom-body{flex:1 1 auto;min-height:0;overflow:auto;padding:14px}
.dsh-loom-tabs{display:flex;gap:2px;padding:0 8px;border-bottom:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);flex:0 0 auto;overflow-x:auto}
.dsh-loom-tab{display:inline-flex;align-items:center;gap:6px;padding:7px 10px;border:0;border-bottom:2px solid transparent;background:none;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;cursor:pointer;white-space:nowrap}
.dsh-loom-tab:hover{color:var(--dsw-alias-label-primary)}
.dsh-loom-tab.is-active{color:var(--dsw-alias-label-primary);border-bottom-color:var(--dsw-alias-brand-primary)}
.dsh-loom-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:10px}
.dsh-loom-card{border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1);padding:11px 12px;display:flex;flex-direction:column;gap:7px}
.dsh-loom-card.is-selected{border-color:var(--dsw-alias-brand-primary)}
.dsh-loom-card-head{display:flex;align-items:center;gap:8px;justify-content:space-between}
.dsh-loom-card-name{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsh-loom-card-root{font-size:11px;color:var(--dsw-alias-label-secondary);word-break:break-all}
.dsh-loom-metrics{display:flex;flex-wrap:wrap;gap:10px;font-size:12px;color:var(--dsw-alias-label-secondary)}
.dsh-loom-metrics b{color:var(--dsw-alias-label-primary);font-weight:600}
.dsh-loom-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.dsh-loom-input{flex:1 1 220px;min-width:160px;padding:6px 9px;border-radius:6px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px}
.dsh-loom-input:focus{outline:none;border-color:var(--dsw-alias-brand-primary)}
.dsh-loom-form{display:flex;flex-direction:row;align-items:flex-end;gap:10px;flex-wrap:wrap;max-width:720px}
.dsh-loom-form.is-column{flex-direction:column;align-items:stretch;max-width:640px}
.dsh-loom-form .dsh-loom-code-input{flex:1 1 320px;min-width:220px}
.dsh-loom-field{display:flex;flex-direction:column;gap:4px}
.dsh-loom-label{font-size:12px;color:var(--dsw-alias-label-secondary)}
.dsh-loom-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;padding:40px 16px;text-align:center;color:var(--dsw-alias-label-secondary)}
.dsh-loom-empty-icon{color:var(--dsw-alias-state-idle-primary);opacity:.8}
.dsh-loom-empty-title{color:var(--dsw-alias-label-primary);font-weight:600}
.dsh-loom-empty-hint{font-size:12px;max-width:44ch}
.dsh-loom-spinner{display:inline-flex;align-items:center;gap:7px}
.dsh-loom-spinner-dot{width:9px;height:9px;border-radius:50%;background:var(--dsw-alias-brand-primary);animation:dsh-loom-pulse 1s ease-in-out infinite}
@keyframes dsh-loom-pulse{0%,100%{opacity:.35;transform:scale(.85)}50%{opacity:1;transform:scale(1)}}
.dsh-loom-error{border:1px solid var(--dsw-alias-state-error-primary);border-radius:8px;padding:8px 10px;color:var(--dsw-alias-state-error-primary);background:var(--dsw-alias-bg-layer-1);font-size:12px}
.dsh-loom-error .dsh-loom-row{margin-top:6px}
.dsh-loom-footer{flex:0 0 auto;display:flex;align-items:center;gap:10px;padding:6px 12px;border-top:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);font-size:11px;color:var(--dsw-alias-label-secondary)}
.dsh-loom-sep{width:1px;height:14px;background:var(--dsw-alias-border-l1)}
.dsh-loom-list{display:flex;flex-direction:column;gap:6px}
.dsh-loom-list-row{display:flex;align-items:center;gap:8px;padding:5px 8px;border-radius:6px;border:1px solid transparent}
.dsh-loom-list-row:hover{background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-border-l1)}
.dsh-loom-kv{display:grid;grid-template-columns:auto 1fr;gap:4px 14px;font-size:12px}
.dsh-loom-kv dt{color:var(--dsw-alias-label-secondary)}
.dsh-loom-kv dd{margin:0}
`
