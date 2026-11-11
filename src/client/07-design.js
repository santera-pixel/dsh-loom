// Design layer: one type scale, one spacing rhythm, and the composition
// primitives every tab is built from.
//
// Before this existed each view invented its own padding and the panel read as
// the same row list repeated across tabs. The scale below is the only place a
// size or a gap is allowed to be decided; views name the step, not the pixel.
// Colours still come exclusively from the 14 harness theme tokens.

const DESIGN_CSS = `
/* Affordance, set once: every enabled control shows a pointer, every disabled
   one says so. Individual components do not repeat this. */
.dsh-loom-panel button:not(:disabled),
.dsh-loom-panel [role="button"]:not([aria-disabled="true"]),
.dsh-loom-panel summary,
.dsh-loom-panel select,
.dsh-loom-panel label[for] { cursor: pointer; }
.dsh-loom-panel button:disabled,
.dsh-loom-panel [aria-disabled="true"] { cursor: not-allowed; }

.dsh-loom-panel{
  --loom-fs-display:19px; --loom-fs-title:14px; --loom-fs-body:13px; --loom-fs-small:12px; --loom-fs-micro:11px;
  --loom-space-1:4px; --loom-space-2:8px; --loom-space-3:12px; --loom-space-4:16px; --loom-space-5:24px; --loom-space-6:32px;
  --loom-radius:8px; --loom-rail:300px;
  --loom-dur-fast:120ms; --loom-dur-base:180ms; --loom-ease:cubic-bezier(.2,.7,.3,1);
}
.dsh-loom-main{flex:1 1 auto;min-height:0;overflow:auto}
.dsh-loom-body{display:flex;flex-direction:column;gap:var(--loom-space-4);padding:var(--loom-space-4) var(--loom-space-4) 28px}
.dsh-loom-spacer{flex:1 1 auto}
.dsh-loom-state{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:var(--loom-space-1);
  padding:var(--loom-space-5) var(--loom-space-4);text-align:center;border:1px dashed var(--dsw-alias-border-l1);
  border-radius:var(--loom-radius);background:var(--dsw-alias-bg-layer-1)}
.dsh-loom-page-head{display:flex;align-items:flex-start;justify-content:space-between;gap:var(--loom-space-3);
  padding-bottom:var(--loom-space-3);border-bottom:1px solid var(--dsw-alias-border-l1)}
.dsh-loom-page-heading{display:flex;flex-direction:column;gap:2px;min-width:0}
.dsh-loom-eyebrow{font-size:var(--loom-fs-micro);letter-spacing:.09em;text-transform:uppercase;color:var(--dsw-alias-label-secondary)}
.dsh-loom-page-title{margin:0;font-size:var(--loom-fs-display);line-height:1.25;font-weight:600;letter-spacing:-.01em;color:var(--dsw-alias-label-primary)}
.dsh-loom-page-meta{font-size:var(--loom-fs-small);color:var(--dsw-alias-label-secondary)}
.dsh-loom-page-actions{display:flex;align-items:center;gap:var(--loom-space-2);flex-wrap:wrap;justify-content:flex-end;flex:0 0 auto}
.dsh-loom-section{display:flex;flex-direction:column;gap:var(--loom-space-2);min-width:0}
.dsh-loom-section-head{display:flex;align-items:baseline;gap:var(--loom-space-2);padding-bottom:var(--loom-space-1);
  border-bottom:1px solid var(--dsw-alias-border-l1)}
.dsh-loom-section-title{margin:0;font-size:var(--loom-fs-title);font-weight:600;letter-spacing:.005em}
.dsh-loom-section-meta{font-size:var(--loom-fs-micro);color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.dsh-loom-section-body{display:flex;flex-direction:column;gap:var(--loom-space-2);min-width:0}
.dsh-loom-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(124px,1fr));gap:var(--loom-space-2)}
.dsh-loom-stat{display:flex;flex-direction:column;gap:1px;padding:10px 12px;border-radius:var(--loom-radius);
  border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1)}
.dsh-loom-stat-value{font-size:var(--loom-fs-display);line-height:1.2;font-weight:600;font-variant-numeric:tabular-nums}
.dsh-loom-stat-label{font-size:var(--loom-fs-micro);letter-spacing:.07em;text-transform:uppercase;color:var(--dsw-alias-label-secondary)}
.dsh-loom-stat-hint{font-size:var(--loom-fs-micro);color:var(--dsw-alias-label-secondary)}
.dsh-loom-split{display:grid;grid-template-columns:minmax(0,1fr) var(--loom-rail);gap:var(--loom-space-3);align-items:start}
.dsh-loom-split-aside{position:sticky;top:0;display:flex;flex-direction:column;gap:var(--loom-space-2);min-width:0}
.dsh-loom-prose{margin:0;max-width:68ch;font-size:var(--loom-fs-small);line-height:1.55;color:var(--dsw-alias-label-secondary)}
.dsh-loom-strong{color:var(--dsw-alias-label-primary);font-weight:600}
.dsh-loom-dot{display:inline-block;width:8px;height:8px;border-radius:50%;background:currentColor;flex:0 0 auto}
.dsh-loom-legend{display:flex;flex-wrap:wrap;gap:6px 12px}
.dsh-loom-legend-item{display:inline-flex;align-items:center;gap:5px;font-size:var(--loom-fs-micro);color:var(--dsw-alias-label-secondary)}
.dsh-loom-panel-card{border:1px solid var(--dsw-alias-border-l1);border-radius:var(--loom-radius);
  background:var(--dsw-alias-bg-layer-1);padding:var(--loom-space-3)}
.dsh-loom-stack{display:flex;flex-direction:column;gap:var(--loom-space-2)}
.dsh-loom-tree-line{display:flex;align-items:baseline;gap:var(--loom-space-2);min-width:0}
.dsh-loom-grow{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsh-loom-mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:var(--loom-fs-micro);font-variant-numeric:tabular-nums}
.dsh-loom-toggle{display:flex;align-items:flex-start;gap:var(--loom-space-2);cursor:pointer}
.dsh-loom-toggle input{margin:2px 0 0;flex:0 0 auto}
.dsh-loom-toggle-text{display:flex;flex-direction:column;gap:1px}
.dsh-loom-arch-row{flex-direction:column;align-items:stretch;gap:6px}
.dsh-loom-body .dsh-loom-field{margin-bottom:0}
/* An input inside a stacked field must not inherit the row's 220px flex basis , 
   in a column container that basis is a height, which made the number fields
   220 px tall. */
.dsh-loom-field .dsh-loom-input{flex:0 1 auto;width:100%;box-sizing:border-box}
.dsh-loom-field-error{color:var(--dsw-alias-state-error-primary);font-size:var(--loom-fs-small);line-height:1.4}
.dsh-loom-root-preview{display:flex;flex-direction:column;gap:6px;margin-top:6px;padding:10px 12px;
  border-radius:var(--loom-radius);border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1)}
.dsh-loom-root-preview.is-ok{border-color:var(--dsw-alias-border-l2)}
.dsh-loom-root-preview.is-blocked{border-color:var(--dsw-alias-state-warn-primary)}
.dsh-loom-root-axis{display:flex;gap:6px;align-items:baseline}
.dsh-loom-root-summary{font-size:var(--loom-fs-small);color:var(--dsw-alias-label-primary)}
.dsh-loom-root-notes{margin:0;padding-left:16px;display:flex;flex-direction:column;gap:2px;
  font-size:var(--loom-fs-micro);color:var(--dsw-alias-label-secondary)}
.dsh-loom-chip.is-action{cursor:pointer;font:inherit;font-size:var(--loom-fs-micro)}
.dsh-loom-chip.is-action:hover{border-color:var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2)}
.dsh-loom-graph-wrap{height:min(58vh,560px);min-height:320px}
.dsh-loom-graph-canvas{height:100%;max-height:none}
/* Motion: short, one purpose each, and only transform/opacity ever animate. */
.dsh-loom-btn, .dsh-loom-graph-tool, .dsh-loom-card, .dsh-loom-list-row, .dsh-loom-chip, .dsh-loom-tab{
  transition: transform var(--loom-dur-fast) var(--loom-ease), opacity var(--loom-dur-fast) var(--loom-ease);
}
.dsh-loom-btn:active:not(:disabled), .dsh-loom-graph-tool:active{transform:translateY(1px)}
.dsh-loom-card:hover{transform:translateY(-1px)}
.dsh-loom-list-row:hover{transform:translateX(1px)}
@media (prefers-reduced-motion: reduce){
  .dsh-loom-panel *, .dsh-loom-panel *::before, .dsh-loom-panel *::after{
    animation-duration:1ms !important; animation-iteration-count:1 !important; transition-duration:1ms !important;
  }
}
@media (max-width: 860px){
  .dsh-loom-split{grid-template-columns:minmax(0,1fr)}
  .dsh-loom-split-aside{position:static}
  .dsh-loom-graph-wrap{height:46vh}
}
`

/** Page header: eyebrow, title, meta line, and the tab's primary actions. */
function PageHead({ eyebrow, title, meta, actions }) {
  return h(
    'header',
    { className: 'dsh-loom-page-head' },
    h(
      'div',
      { className: 'dsh-loom-page-heading' },
      eyebrow ? h('div', { className: 'dsh-loom-eyebrow' }, eyebrow) : null,
      h('h1', { className: 'dsh-loom-page-title' }, title),
      meta ? h('div', { className: 'dsh-loom-page-meta' }, meta) : null,
    ),
    actions ? h('div', { className: 'dsh-loom-page-actions' }, actions) : null,
  )
}

/** Named band: a ruled title row over one block of content. */
function Section({ title, meta, actions, children, className }) {
  return h(
    'section',
    { className: cx('dsh-loom-section', className) },
    title !== undefined || actions !== undefined
      ? h(
          'div',
          { className: 'dsh-loom-section-head' },
          title !== undefined ? h('h2', { className: 'dsh-loom-section-title' }, title) : null,
          meta !== undefined ? h('span', { className: 'dsh-loom-section-meta' }, meta) : null,
          h('span', { className: 'dsh-loom-spacer' }),
          actions ?? null,
        )
      : null,
    h('div', { className: 'dsh-loom-section-body' }, children),
  )
}

/** One number with its label: the unit of an at-a-glance band. */
function Stat({ label, value, hint }) {
  return h(
    'div',
    { className: 'dsh-loom-stat' },
    h('div', { className: 'dsh-loom-stat-value' }, value),
    h('div', { className: 'dsh-loom-stat-label' }, label),
    hint !== undefined ? h('div', { className: 'dsh-loom-stat-hint' }, hint) : null,
  )
}

/** A row of stats for the counts a tab is answering with. */
function StatGrid({ stats }) {
  return h('div', { className: 'dsh-loom-stats' }, stats.map((stat) => h(Stat, { key: stat.label, ...stat })))
}

/** Master/detail: content on the left, a sticky rail for the answer on the right. */
function Split({ children, aside, resizable = false, storageKey = 'loom.rail.width' }) {
  // Views pass arrays; key them here so React sees a stable list either way.
  const keyed = (value) => (Array.isArray(value) ? value.map((child, index) => (child === null ? null : h(React.Fragment, { key: `slot-${index}` }, child))) : value)
  const [width, setWidth] = React.useState(() => readSession(storageKey, 300))
  const clamp = (value) => Math.max(220, Math.min(560, value))
  React.useEffect(() => {
    if (resizable) writeSession(storageKey, width)
  }, [resizable, storageKey, width])
  const onMouseDown = (event) => {
    if (!resizable) return
    event.preventDefault()
    const startX = event.clientX
    const startWidth = width
    const move = (moveEvent) => setWidth(clamp(startWidth + (startX - moveEvent.clientX)))
    const up = () => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }
  const nudge = (delta) => setWidth((value) => clamp(value + delta))
  return h(
    'div',
    {
      className: cx('dsh-loom-split', resizable && 'is-resizable'),
      style: resizable ? { gridTemplateColumns: `minmax(0,1fr) 10px ${width}px` } : undefined,
    },
    h('div', { className: 'dsh-loom-stack' }, keyed(children)),
    resizable
      ? h(
          'div',
          {
            className: 'dsh-loom-split-handle',
            role: 'separator',
            tabIndex: 0,
            'aria-orientation': 'vertical',
            'aria-label': 'Resize inspector',
            'aria-valuenow': width,
            onMouseDown,
            onKeyDown: (event) => {
              if (event.key === 'ArrowLeft') {
                event.preventDefault()
                nudge(-16)
              } else if (event.key === 'ArrowRight') {
                event.preventDefault()
                nudge(16)
              }
            },
          },
          h('span', { className: 'dsh-loom-split-grip' }),
        )
      : null,
    h('aside', { className: 'dsh-loom-split-aside' }, keyed(aside)),
  )
}

/** A designed empty state: icon, reason, and the next action when one exists. */
function StateBlock({ icon = 'loom', title, hint, action }) {
  return h(
    'div',
    { className: 'dsh-loom-state' },
    h(Empty, { icon, title, hint, action }),
  )
}

/** Legend row shared by the graph and architecture tabs. */
function Legend({ items }) {
  return h(
    'div',
    { className: 'dsh-loom-legend' },
    items.filter(Boolean).map((item) => h(
      'span',
      { key: item.label, className: 'dsh-loom-legend-item' },
      h('span', { className: 'dsh-loom-dot', style: { color: item.colour } }),
      item.label,
    )),
  )
}
