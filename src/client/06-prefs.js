// Loom client — interface preferences that should outlive a page reload.
//
// Three things cost the user real time when they reset on every refresh: the
// project they were reading, the dossier tab they were using, and the sphere
// filter they settled on. They live in one versioned key so a future change can
// migrate instead of guessing, and every access is best-effort: storage can be
// disabled, full, or absent (tests, embedded webviews), and that must never
// break the panel.

const PREFS_KEY = 'loom.prefs.v1'

/** Read the whole preference object; a corrupt value is treated as empty. */
function readPrefs() {
  try {
    const raw = window.localStorage.getItem(PREFS_KEY)
    if (raw === null) return {}
    const parsed = JSON.parse(raw)
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch (error) {
    return {}
  }
}

/** One preference with a fallback. */
function pref(key, fallback) {
  const value = readPrefs()[key]
  return value === undefined || value === null ? fallback : value
}

/** Merge and persist; returns the merged object even when storage refused. */
function writePrefs(patch) {
  const merged = { ...readPrefs(), ...patch }
  try {
    window.localStorage.setItem(PREFS_KEY, JSON.stringify(merged))
  } catch (error) {
    // Preferences are a convenience, not state the panel depends on.
  }
  return merged
}

/** Clipboard write with a fallback for runtimes without the async API. */
async function copyText(text) {
  const value = String(text ?? '')
  if (value === '') return false
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(value)
      return true
    }
  } catch (error) {
    // Fall through to the selection trick below.
  }
  try {
    const area = document.createElement('textarea')
    area.value = value
    area.setAttribute('readonly', '')
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    const copied = typeof document.execCommand === 'function' ? document.execCommand('copy') : false
    document.body.removeChild(area)
    return copied === true
  } catch (error) {
    return false
  }
}

/** Tiny copy affordance: confirms in place, then returns to its label. */
function CopyButton({ text, title, label }) {
  const [state, setState] = React.useState('idle')
  const timer = React.useRef(null)
  React.useEffect(() => () => { if (timer.current !== null) clearTimeout(timer.current) }, [])
  const visible = state === 'idle' ? (label || 'copy') : state === 'copied' ? 'copied' : 'failed'
  return h(
    'button',
    {
      type: 'button',
      className: cx('loom-copy', state !== 'idle' && `is-${state}`),
      title: title || `Copy ${String(text ?? '')}`,
      'aria-label': title || `Copy ${String(text ?? '')}`,
      onClick: async (event) => {
        if (event !== undefined && typeof event.stopPropagation === 'function') event.stopPropagation()
        const copied = await copyText(text)
        setState(copied ? 'copied' : 'failed')
        if (timer.current !== null) clearTimeout(timer.current)
        timer.current = setTimeout(() => setState('idle'), 1200)
      },
    },
    visible,
  )
}
