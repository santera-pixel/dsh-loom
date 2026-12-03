// Loom client — slot registration and lifecycle.
//
// The panel takes the harness main area and a sidebar entry; both are disposed
// together with the injected stylesheet when the plugin unloads.

function LoomGlyph({ size }) {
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
      { className: 'loom' },
      h(
        'div',
        { className: 'loom-boot' },
        h('b', null, 'LOOM'),
        h('span', null, 'the panel hit an error'),
        h(ErrorNote, null, String((this.state.error && this.state.error.message) || this.state.error)),
        h(Button, { kind: 'primary', onClick: () => this.setState({ error: null }) }, 'Try again'),
      ),
    )
  }
}

function LoomPanel() {
  return h(
    'div',
    { className: 'loom-root', style: { height: '100%', minHeight: 0, display: 'flex', flexDirection: 'column' } },
    h(PanelBoundary, null, h(App)),
  )
}

function apply(ctx) {
  const disposers = []
  const insertStyle = () => {
    const element = document.createElement('style')
    element.setAttribute('data-plugin', PANEL_ID)
    element.textContent = LOOM_CSS + PICKER_CSS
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

  // The OS folder dialog, when this host composes one. Optional: a host without
  // it leaves the panel on its own listing, and the rail says so. The context is
  // handed over rather than the service, because uiWorkspace may be composed
  // after this panel mounts.
  const restorePicker = setNativePicker(ctx)

  const registerMain = () => slots.register({ name: 'main', key: PANEL_ID }, LoomPanel)
  try {
    disposers.push(slots.inject('main', registerMain))
    disposers.push(
      slots.inject('sidebar.panellist', () =>
        slots.register({ name: 'sidebar.panellist', id: PANEL_ID, order: PANEL_ORDER, label: () => 'Loom' }, LoomGlyph),
      ),
    )
  } catch (error) {
    console.error('[dsh-loom] slot registration failed', error)
  }

  ctx.effect(() => () => {
    restorePicker()
    for (const dispose of disposers.splice(0)) {
      try {
        dispose()
      } catch (error) {
        console.error('[dsh-loom] dispose failed', error)
      }
    }
  }, 'dsh-loom: client')
}
