// Loom client half â€” slot registration and lifecycle.
//
// The panel takes the harness main area and a sidebar entry; both are disposed
// together with the injected stylesheet when the plugin unloads.

/** Sidebar glyph. */
function LoomIcon({ size }) {
  return h(Icon, { name: 'loom', size: size || 16 })
}

/** Keep one failing render from blanking the whole harness shell. */
class PanelBoundary extends React.Component {
  constructor(props) {
    super(props)
    this.state = { error: null }
  }

  static getDerivedStateFromError(error) {
    return { error }
  }

  componentDidCatch(error) {
    console.error('[dsh-loom] panel render failed', error)
  }

  render() {
    if (this.state.error === null) return this.props.children
    return h(
      'div',
      { className: 'dsh-loom-empty', style: { height: '100%' } },
      h(Icon, { name: 'warning', size: 22, className: 'dsh-loom-empty-icon' }),
      h('div', { className: 'dsh-loom-empty-title' }, 'Loom hit an error'),
      h('div', { className: 'dsh-loom-empty-hint' }, String((this.state.error && this.state.error.message) || this.state.error)),
      h(
        'button',
        { type: 'button', className: 'dsh-loom-btn is-primary', onClick: () => this.setState({ error: null }) },
        'Try again',
      ),
    )
  }
}

/** Panel root: full-height column, boundary around the app. */
function LoomPanel({ store }) {
  return h(
    'div',
    {
      className: 'dsh-loom-panel',
      style: { height: '100%', minHeight: 0, display: 'flex', flexDirection: 'column' },
    },
    h(PanelBoundary, null, h(App, { store })),
  )
}

function apply(ctx) {
  const store = createStore()
  const disposers = []

  const insertStyle = () => {
    const element = document.createElement('style')
    element.setAttribute('data-plugin', PANEL_ID)
    element.textContent = BASE_CSS + VIEW_CSS + DESIGN_CSS + SHELL_CSS + HERO_CSS
    document.head.appendChild(element)
    return () => {
      if (element.parentNode) element.parentNode.removeChild(element)
    }
  }

  try {
    disposers.push(insertStyle())
  } catch (error) {
    console.error('[dsh-loom] could not inject styles', error)
  }

  const slots = ctx.get('slots')
  if (slots === undefined || slots === null) {
    console.warn('[dsh-loom] slots service is unavailable; the panel cannot mount')
    return
  }

  const Panel = () => h(LoomPanel, { store })

  try {
    disposers.push(slots.inject('main', () => slots.register({ name: 'main', key: PANEL_ID }, Panel)))
    disposers.push(
      slots.inject('sidebar.panellist', () =>
        slots.register({ name: 'sidebar.panellist', id: PANEL_ID, order: PANEL_ORDER, label: () => 'Loom' }, LoomIcon),
      ),
    )
  } catch (error) {
    console.error('[dsh-loom] slot registration failed', error)
  }

  void store.boot()

  ctx.effect(() => () => {
    for (const dispose of disposers.splice(0)) {
      try {
        dispose()
      } catch (error) {
        console.error('[dsh-loom] dispose failed', error)
      }
    }
    store.dispose()
  }, 'dsh-loom: client')
}
