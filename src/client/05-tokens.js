// Loom client — the visual language.
//
// One dark instrument panel: hairline rules on near-black, a single cool-grey
// neutral ramp, one accent with three steps, and three semantic pairs. Colour
// carries state and node kind; it never carries decoration. Every text pair in
// this sheet is measured against the panel surface in docs/DESIGN.md.
//
// The rule that keeps it from drifting back to neon: a shadow may only be black
// (elevation), never a colour (glow), and a gradient may only move lightness
// inside one hue, never between two hues.

const ACCENTS = {
  accent: '#7170FF',
  'accent-hi': '#828fff',
  success: '#46A758',
  warning: '#FFB224',
  danger: '#E5484D',
  ink: '#e8ebef',
  'ink-2': '#a8b0ba',
  'ink-3': '#8b939e',
  'ink-4': '#7c848f',
}

// Fills are the only place a saturated colour sits behind text, and the label on
// them is always white. A fill is never used as text itself: #5E6AD2 is 4.14:1
// on the panel, which is a fill, not a word.
const FILLS = {
  accent: '#5E6AD2',
  success: '#08872B',
  warning: '#A06100',
  danger: '#AE0B29',
}

// Node kinds. Colour reinforces a label that is always next to it; it never
// stands alone. Every value clears 4.5:1 on the panel, and the six chromatic
// kinds sit at least 43 degrees apart in hue — contrast ratio between two hues
// is not a distinguishability measure (two colours can share a luminance and
// still read apart), so hue separation is what tests/board.mjs guards.
// Variable is the neutral "unclassified" step and is deliberately grey.
const KINDS = {
  Function: '#8f7ce8',
  Method: '#8f7ce8',
  Interface: '#e06c9f',
  Type: '#e06c9f',
  Module: '#d19a66',
  Class: '#98c379',
  Route: '#4ec9a8',
  File: '#61afef',
  Folder: '#61afef',
  Variable: '#8b939e',
}

const LOOM_CSS = `
.loom{
  /* surfaces: one cool-grey axis, hue 255-268, chroma under .03 */
  --bg-0:#07080a; --bg-1:#0b0d12; --bg-2:#0f1114; --bg-3:#14171b; --bg-4:#1a1f26; --bg-5:#232a33;
  --panel:#0b0d12; --panel-2:#0f1114; --raise:#14171b;
  /* rules: only line-3 is strong enough to carry state */
  --line:#1a1f26; --line-1:#1a1f26; --line-2:#2e3641; --line-3:#5a6573;
  /* text: four steps, ink-4 is the floor */
  --ink:#e8ebef; --ink-1:#e8ebef; --ink-2:#a8b0ba; --ink-3:#8b939e; --ink-4:#7c848f;
  /* accent: one hue, three steps */
  --accent:${ACCENTS.accent}; --accent-hi:${ACCENTS['accent-hi']}; --accent-fill:${FILLS.accent};
  /* semantic: a text step and a fill step each */
  --success:${ACCENTS.success}; --success-fill:${FILLS.success};
  --warning:${ACCENTS.warning}; --warning-fill:${FILLS.warning};
  --danger:${ACCENTS.danger}; --danger-fill:${FILLS.danger};
  /* legacy names kept so every part resolves; they add no new hues */
  --magenta:var(--accent); --cyan:var(--accent-hi); --violet:var(--accent);
  --green:var(--success); --amber:var(--warning); --lime:var(--success); --red:var(--danger);
  --mint:var(--success);
  --mono:ui-monospace,SFMono-Regular,"Cascadia Mono",Menlo,Consolas,monospace;
  height:100%; min-height:0; display:flex; flex-direction:column;
  background:var(--dsw-alias-bg-base,var(--bg-1));
  color:var(--ink);
  font:12px/1.45 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;
  overflow:hidden;
}
.loom *, .loom *::before, .loom *::after{box-sizing:border-box}
.loom ::selection{background:color-mix(in srgb,var(--accent) 30%,transparent)}
.loom-scroll{overflow:auto;scrollbar-width:thin;scrollbar-color:var(--bg-5) transparent}
.loom-scroll::-webkit-scrollbar{width:8px;height:8px}
.loom-scroll::-webkit-scrollbar-thumb{background:var(--bg-5);border-radius:8px}

/* ---------------------------------------------------------------- chrome --- */
.loom-top{flex:0 0 auto;display:flex;align-items:center;gap:18px;row-gap:8px;flex-wrap:wrap;padding:10px 16px;
  border-bottom:1px solid var(--line);background:linear-gradient(180deg,rgba(255,255,255,.03),transparent)}
.loom-word{display:flex;flex-direction:column;gap:1px;min-width:0}
.loom-word b{font-size:15px;letter-spacing:.34em;font-weight:700;color:var(--ink-1)}
.loom-word span{font-family:var(--mono);font-size:10px;letter-spacing:.18em;color:var(--ink-3);text-transform:uppercase}
.loom-kpis{margin-left:auto;display:flex;align-items:stretch;gap:0}
.loom-kpi{display:flex;flex-direction:column;gap:1px;padding:0 14px;border-left:1px solid var(--line);min-width:88px}
.loom-kpi:first-child{border-left:0}
.loom-kpi b{font-family:var(--mono);font-size:19px;line-height:1.1;font-weight:600;letter-spacing:-.01em;font-variant-numeric:tabular-nums;color:var(--ink-1)}
.loom-kpi span{font-family:var(--mono);font-size:10px;letter-spacing:.16em;color:var(--ink-3);text-transform:uppercase}
.loom-kpi em{font-family:var(--mono);font-size:10px;font-style:normal;color:var(--ink-3)}
/* The headline metric is the one number allowed to carry the accent; the rest
   are data and stay ink. No numeral glows. */
.loom-kpi.is-hot b{color:var(--accent)}
.loom-kpi.is-cool b{color:var(--ink-1)}

/* ---------------------------------------------------------------- layout --- */
.loom-main{flex:1 1 auto;min-height:0;display:grid;gap:12px;padding:12px 16px 18px;overflow:auto;
  grid-template-columns:minmax(232px,268px) minmax(0,1fr) minmax(232px,300px);
  grid-template-rows:minmax(280px,44vh) auto;grid-template-areas:"rail hero side" "rail cards side"}
.loom-rail{grid-area:rail;display:flex;flex-direction:column;gap:12px;min-height:0;overflow:auto;scrollbar-width:thin}
.loom-rail > *,.loom-side > *{flex:0 0 auto}
.loom-hero{grid-area:hero;position:relative;min-height:0;border:1px solid var(--line);border-radius:4px;
  background:var(--bg-0);overflow:hidden}
.loom-stage{position:absolute;inset:0}
.loom-side{grid-area:side;display:flex;flex-direction:column;gap:12px;min-height:0;overflow:auto;scrollbar-width:thin}
.loom-cards{grid-area:cards;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;align-items:start}

/* ---------------------------------------------------------------- panels --- */
.loom-panel{display:flex;flex-direction:column;min-width:0;border:1px solid var(--line);border-radius:4px;
  background:linear-gradient(180deg,var(--panel-2),var(--panel));position:relative}
.loom-panel::before{content:"";position:absolute;inset:0 0 auto 0;height:1px;
  background:linear-gradient(90deg,var(--accent,transparent),transparent 55%);opacity:.75}
.loom-panel-head{display:flex;align-items:center;gap:8px;padding:8px 10px 7px;border-bottom:1px solid var(--line)}
.loom-panel-head b{font-family:var(--mono);font-size:10px;letter-spacing:.16em;text-transform:uppercase;font-weight:600}
.loom-panel-head .loom-sq{width:6px;height:6px;background:var(--accent);flex:0 0 auto}
.loom-panel-head .loom-count{margin-left:auto;font-family:var(--mono);font-size:10px;color:var(--ink-3);letter-spacing:.08em}
.loom-panel-body{padding:10px;display:flex;flex-direction:column;gap:8px;min-width:0}
.loom-panel-body.tight{padding:6px 8px}
.loom-panel-body.flush{padding:0}

/* ------------------------------------------------------------------ type --- */
.loom-label{font-family:var(--mono);font-size:10px;letter-spacing:.14em;text-transform:uppercase;color:var(--ink-3)}
.loom-mono{font-family:var(--mono);font-variant-numeric:tabular-nums}
.loom-muted{color:var(--ink-3)}
.loom-dim{color:var(--ink-2)}
.loom-prose{margin:0;font-size:11.5px;line-height:1.55;color:var(--ink-2)}
.loom-row{display:flex;align-items:center;gap:8px;min-width:0}
.loom-col{display:flex;flex-direction:column;gap:6px;min-width:0}
/* A form row wraps instead of squeezing: the drawer is 560px and the trace
   form carries two inputs, a select and a button. */
.loom-form{display:flex;flex-wrap:wrap;align-items:center;gap:6px;min-width:0}
.loom-form .loom-input{flex:1 1 140px;width:auto;min-width:0}
.loom-form .loom-select{flex:0 0 auto}
.loom-spacer{flex:1 1 auto}
.loom-trunc{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}

/* -------------------------------------------------------------- controls --- */
.loom-btn{display:inline-flex;align-items:center;gap:6px;height:24px;padding:0 9px;border-radius:3px;
  border:1px solid var(--line-2);background:rgba(255,255,255,.03);color:var(--ink);
  font-family:var(--mono);font-size:10px;letter-spacing:.08em;text-transform:uppercase;cursor:pointer;
  transition:border-color 120ms ease,background 120ms ease,transform 120ms ease}
.loom-btn:hover{border-color:var(--line-3);background:rgba(255,255,255,.06)}
.loom-btn:active{transform:translateY(1px)}
.loom-btn:disabled{opacity:.38;cursor:not-allowed}
.loom-btn:focus-visible{outline:2px solid var(--accent-hi);outline-offset:1px}
/* The one filled control: accent-fill behind a white label, 4.70:1. */
.loom-btn.is-primary{border-color:var(--accent-fill);background:var(--accent-fill);color:#fff}
.loom-btn.is-primary:hover{border-color:var(--accent-hi)}
.loom-btn.is-ghost{border-color:transparent;background:transparent;color:var(--ink-2)}
.loom-btn.is-danger{border-color:color-mix(in srgb,var(--danger) 55%,transparent);color:var(--danger)}
.loom-input{width:100%;height:26px;padding:0 8px;border-radius:3px;border:1px solid var(--line-2);
  background:var(--bg-0);color:var(--ink);font-family:var(--mono);font-size:11px}
.loom-input:focus{outline:2px solid var(--accent-hi);outline-offset:0;border-color:var(--accent-hi)}
.loom-input::placeholder{color:var(--ink-4)}
textarea.loom-input{height:auto;padding:7px 8px;resize:vertical;line-height:1.5}
.loom-field{display:flex;flex-direction:column;gap:4px;min-width:0}
.loom-field-error{font-family:var(--mono);font-size:10px;color:var(--danger);line-height:1.4}
.loom-select{height:26px;padding:0 6px;border-radius:3px;border:1px solid var(--line-2);background:var(--bg-0);
  color:var(--ink);font-family:var(--mono);font-size:10.5px}
.loom-check{display:flex;align-items:flex-start;gap:7px;cursor:pointer;font-size:11px;color:var(--ink-2)}
.loom-check input{margin:2px 0 0;accent-color:var(--accent)}

/* ------------------------------------------------------------------ data --- */
.loom-pill{display:inline-flex;align-items:center;gap:5px;height:19px;padding:0 7px;border-radius:999px;
  border:1px solid var(--line-2);font-family:var(--mono);font-size:10px;letter-spacing:.06em;
  color:var(--ink-2);background:rgba(255,255,255,.02);white-space:nowrap;max-width:100%}
.loom-pill.is-hot{border-color:color-mix(in srgb,var(--accent) 50%,transparent);color:var(--accent);background:color-mix(in srgb,var(--accent) 8%,transparent)}
.loom-pill.is-cool{border-color:color-mix(in srgb,var(--accent-hi) 45%,transparent);color:var(--accent-hi);background:color-mix(in srgb,var(--accent-hi) 6%,transparent)}
.loom-pill.is-good{border-color:color-mix(in srgb,var(--success) 45%,transparent);color:var(--success);background:color-mix(in srgb,var(--success) 6%,transparent)}
.loom-pill.is-warn{border-color:color-mix(in srgb,var(--warning) 45%,transparent);color:var(--warning);background:color-mix(in srgb,var(--warning) 7%,transparent)}
.loom-pill.is-bad{border-color:color-mix(in srgb,var(--danger) 45%,transparent);color:var(--danger);background:color-mix(in srgb,var(--danger) 7%,transparent)}
.loom-pill button{all:unset;cursor:pointer;display:inline-flex}
.loom-dot{width:5px;height:5px;border-radius:50%;background:var(--ink-3);flex:0 0 auto}
.loom-dot.is-hot{background:var(--accent)}
.loom-dot.is-cool{background:var(--accent-hi)}
.loom-dot.is-good{background:var(--success)}
.loom-dot.is-warn{background:var(--warning)}
.loom-dot.is-bad{background:var(--danger)}
.loom-spark{display:flex;align-items:flex-end;gap:1.5px;height:26px}
.loom-spark i{flex:1 1 auto;min-width:1px;background:linear-gradient(180deg,var(--accent),color-mix(in srgb,var(--accent) 15%,transparent));border-radius:1px 1px 0 0;opacity:.85}
.loom-meter{height:3px;background:rgba(255,255,255,.06);border-radius:2px;overflow:hidden}
.loom-meter i{display:block;height:100%;background:var(--accent-hi)}
.loom-list{display:flex;flex-direction:column}
.loom-line{display:flex;align-items:center;gap:8px;padding:5px 0;border-top:1px solid var(--line);min-width:0}
.loom-line:first-child{border-top:0}
.loom-line[role=button]{cursor:pointer}
.loom-line[role=button]:hover{background:rgba(255,255,255,.025)}
.loom-line.is-selected{background:color-mix(in srgb,var(--accent) 10%,transparent)}
.loom-code{margin:0;padding:8px 9px;max-height:230px;overflow:auto;border-top:1px solid var(--line);
  background:var(--bg-0);font-family:var(--mono);font-size:10.5px;line-height:1.55;color:var(--ink-2);white-space:pre}
.loom-empty{display:flex;flex-direction:column;align-items:flex-start;gap:4px;padding:10px 0;color:var(--ink-3);font-size:11px}
.loom-empty b{color:var(--ink-2);font-weight:600;font-size:11.5px}
.loom-error{border:1px solid color-mix(in srgb,var(--danger) 45%,transparent);background:color-mix(in srgb,var(--danger) 7%,transparent);color:var(--danger);
  border-radius:3px;padding:6px 8px;font-family:var(--mono);font-size:10.5px;line-height:1.45}

/* ------------------------------------------------------------------ hero --- */
.loom-hero canvas{position:absolute;inset:0;width:100%;height:100%;display:block;cursor:grab}
.loom-hero canvas:active{cursor:grabbing}
.loom-hero canvas:focus-visible{outline:2px solid var(--accent-hi);outline-offset:-3px}
.loom-hero-hud{position:absolute;inset:0;pointer-events:none;display:flex;flex-direction:column;justify-content:flex-end;gap:6px;padding:12px 12px 10px}
.loom-hero-hud .loom-row{pointer-events:auto}
.loom-hero-title{display:flex;flex-direction:column;gap:2px}
.loom-hero-title b{font-family:var(--mono);font-size:10px;letter-spacing:.22em;color:var(--ink-2);text-transform:uppercase}
.loom-hero-title span{font-family:var(--mono);font-size:10px;color:var(--ink-3);letter-spacing:.1em}
.loom-chip{position:absolute;transform:translate(-50%,-50%);display:flex;align-items:center;gap:7px;
  padding:5px 9px;border-radius:3px;border:1px solid var(--line-2);background:rgba(7,8,10,.86);
  backdrop-filter:blur(6px);font-family:var(--mono);font-size:10px;letter-spacing:.1em;text-transform:uppercase;
  color:var(--ink);cursor:pointer;pointer-events:auto;transition:border-color 120ms ease,background 120ms ease}
.loom-chip::after{content:"";position:absolute;left:50%;bottom:-7px;width:1px;height:7px;background:var(--line-2)}
.loom-chip:hover{border-color:var(--accent);background:var(--bg-3)}
.loom-chip i{width:5px;height:5px;border-radius:50%;background:var(--accent)}
.loom-hero-legend{display:flex;flex-wrap:wrap;gap:10px}
.loom-hero-legend span{display:inline-flex;align-items:center;gap:5px;font-family:var(--mono);font-size:10px;
  letter-spacing:.1em;color:var(--ink-3);text-transform:uppercase}
.loom-hero-legend i{width:4px;height:4px;border-radius:50%;background:currentColor}
.loom-hero-selected{font-family:var(--mono);font-size:10px;letter-spacing:.1em;color:var(--ink-2);text-transform:uppercase}
.loom-hero-selected b{color:var(--ink-1);text-transform:none;font-size:11px;letter-spacing:0}
.loom-hero-hint{font-family:var(--mono);font-size:10px;color:var(--ink-3);letter-spacing:.08em}
.loom-hero-state{font-family:var(--mono);font-size:10px;letter-spacing:.12em;text-transform:uppercase;color:var(--ink-3)}
.loom-hero-state.is-on{color:var(--success)}
.loom-hero-state.is-hot{color:var(--accent)}
.loom-hero-hint.is-end{margin-left:auto}
.loom-chip.is-selected{background:color-mix(in srgb,var(--accent) 18%,transparent);border-color:var(--accent-hi);color:var(--ink-1);font-weight:600}
.loom-chip.is-selected em{color:var(--ink-1) !important}
.loom-health{display:flex;flex-direction:column;gap:5px}
.loom-health-row{display:flex;align-items:center;gap:7px;padding:3px 0;border-bottom:1px solid var(--line-1);cursor:help}
.loom-health-row:last-of-type{border-bottom:0}
.loom-health-label{font-family:var(--mono);font-size:10px;color:var(--ink-2);letter-spacing:.02em}
.loom-health-detail summary{cursor:pointer;font-family:var(--mono);font-size:10px;color:var(--ink-3);letter-spacing:.08em;text-transform:uppercase;padding:2px 0}
.loom-health-detail ul{margin:2px 0 4px;padding-left:14px;max-height:86px;overflow:auto}
.loom-health-detail li{font-family:var(--mono);font-size:10px;color:var(--ink-3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.loom-hint-line{font-family:var(--mono);font-size:10px;color:var(--ink-3);line-height:1.5}
.loom-count[title]{cursor:help}
.loom-hero-fallback{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:var(--ink-3);font-family:var(--mono);font-size:10px}
.loom-hero-fallback canvas{position:absolute;inset:0}

/* ------------------------------------------------------------------ misc --- */
.loom-preview{border:1px solid var(--line);border-radius:3px;padding:7px 8px;display:flex;flex-direction:column;gap:5px;background:rgba(255,255,255,.015)}
.loom-preview.is-blocked{border-color:color-mix(in srgb,var(--danger) 40%,transparent)}
.loom-preview.is-ok{border-color:color-mix(in srgb,var(--success) 30%,transparent)}
.loom-preview ul{margin:0;padding-left:13px;font-size:10.5px;color:var(--ink-2);display:flex;flex-direction:column;gap:2px}
.loom-table{width:100%;border-collapse:collapse;font-family:var(--mono);font-size:10.5px}
.loom-table th{text-align:left;font-weight:500;color:var(--ink-3);font-size:10px;letter-spacing:.12em;text-transform:uppercase;
  padding:5px 8px;border-bottom:1px solid var(--line);position:sticky;top:0;background:var(--panel-2)}
.loom-table td{padding:4px 8px;border-bottom:1px solid var(--line-1);max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.loom-table-wrap{max-height:200px;overflow:auto}
.loom-foot{flex:0 0 auto;display:flex;align-items:center;gap:10px;flex-wrap:wrap;row-gap:4px;padding:5px 16px;border-top:1px solid var(--line);
  font-family:var(--mono);font-size:10px;letter-spacing:.06em;color:var(--ink-3)}
@media (max-width:1180px){
  .loom-main{grid-template-columns:minmax(200px,240px) minmax(0,1fr);grid-template-areas:"rail hero" "cards cards" "side side";grid-template-rows:auto}
  .loom-cards{grid-template-columns:repeat(2,minmax(0,1fr))}
  /* In the stacked layouts the hero row is "auto", and an absolutely positioned
     stage contributes no height; without a floor the sphere collapses. */
  .loom-hero{min-height:380px}
  .loom-word span{display:none}
  /* Auto margins cannot wrap: the KPI block would rather overflow than move to
     a second line. At this width the bar flows instead and the buttons wrap. */
  .loom-kpis{margin-left:0;flex-wrap:wrap}
  .loom-kpi{min-width:64px;padding:0 8px}
}
@media (max-width:820px){
  .loom-main{grid-template-columns:minmax(0,1fr);grid-template-areas:"hero" "rail" "cards" "side"}
  .loom-cards{grid-template-columns:minmax(0,1fr)}
  .loom-hero{min-height:320px}
  .loom-kpis{flex-wrap:wrap;margin-left:0}
  .loom-kpi{min-width:60px;padding:0 8px}
}
/* ------------------------------------------------------------- instruments --- */
.loom-icon{display:block;flex:0 0 auto}
.loom-map circle{vector-effect:non-scaling-stroke}
.loom-step{display:flex;align-items:center;gap:7px;font-family:var(--mono);font-size:10px;color:var(--ink-2)}
.loom-step em{margin-left:auto;font-style:normal;color:var(--ink-3);font-size:10px}
.loom-check{display:inline-flex;align-items:center;justify-content:center;width:12px;height:12px;border-radius:2px;
  border:1px solid var(--line-2);color:transparent;font-size:10px;line-height:1;font-style:normal}
.loom-check.is-done{border-color:color-mix(in srgb,var(--success) 50%,transparent);color:var(--success);background:color-mix(in srgb,var(--success) 10%,transparent)}
.loom-prompt{font-family:var(--mono);font-size:13px;color:var(--accent-hi);line-height:1}
.loom-kind{display:inline-flex;align-items:center;justify-content:center;width:14px;height:14px;border-radius:2px;
  border:1px solid color-mix(in srgb,var(--accent) 45%,transparent);color:var(--accent);background:color-mix(in srgb,var(--accent) 12%,transparent);
  font-family:var(--mono);font-size:10px;font-style:normal;flex:0 0 auto}
.loom-rose{display:flex;flex-direction:column;gap:5px}
.loom-rose-row{display:grid;grid-template-columns:64px 1fr 38px 30px;align-items:center;gap:7px;font-family:var(--mono);font-size:10px;color:var(--ink-2)}
.loom-rose-label{text-transform:uppercase;letter-spacing:.08em;font-size:10px;color:var(--ink-3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.loom-rose-bar{height:3px;border-radius:2px;min-width:2px;opacity:.9}
.loom-rose-row b{font-weight:500;color:var(--ink)}
.loom-rose-row em{font-style:normal;color:var(--ink-3);text-align:right}
.loom-projects{display:flex;flex-direction:column;gap:1px}
.loom-project{display:flex;flex-direction:column;gap:2px;padding:6px 8px;border-radius:3px;cursor:pointer;border:1px solid transparent;min-width:0}
.loom-project:hover{background:rgba(255,255,255,.03)}
.loom-project.is-active{border-color:color-mix(in srgb,var(--accent) 45%,transparent);background:color-mix(in srgb,var(--accent) 9%,transparent)}
.loom-project b{font-size:11.5px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.loom-project span{font-family:var(--mono);font-size:10px;color:var(--ink-3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.loom-hero-big{display:flex;flex-direction:column;gap:1px}
.loom-hero-big b{font-family:var(--mono);font-size:26px;line-height:1.05;letter-spacing:-.02em;font-variant-numeric:tabular-nums}
.loom-hero-big span{font-family:var(--mono);font-size:10px;letter-spacing:.18em;text-transform:uppercase;color:var(--ink-3)}
.loom-split{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.loom-tag{font-family:var(--mono);font-size:10px;letter-spacing:.1em;text-transform:uppercase;color:var(--ink-3)}
.loom-warn{border:1px solid color-mix(in srgb,var(--warning) 40%,transparent);background:color-mix(in srgb,var(--warning) 6%,transparent);color:var(--warning);border-radius:3px;padding:6px 8px;font-size:10.5px;line-height:1.45}
@keyframes loom-pulse{0%,100%{opacity:.55}50%{opacity:1}}
.loom-live{display:inline-flex;align-items:center;gap:5px;font-family:var(--mono);font-size:10px;letter-spacing:.14em;text-transform:uppercase;color:var(--success)}
.loom-live i{width:5px;height:5px;border-radius:50%;background:var(--success);animation:loom-pulse 1.6s ease-in-out infinite}
.loom-tabs{display:flex;gap:2px;border-bottom:1px solid var(--line);padding:0 10px}
.loom-tab{border:0;background:transparent;color:var(--ink-3);font-family:var(--mono);font-size:10px;letter-spacing:.14em;
  text-transform:uppercase;padding:7px 8px;cursor:pointer;border-bottom:1px solid transparent;margin-bottom:-1px}
.loom-tab.is-active{color:var(--ink);border-bottom-color:var(--accent)}
.loom-boot{height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;
  font-family:var(--mono);font-size:11px;color:var(--ink-2);text-align:center;padding:24px}
.loom-boot b{font-size:22px;letter-spacing:.42em;color:var(--ink-1)}
.loom-peek{position:absolute;right:12px;bottom:12px;width:min(390px,70%);z-index:3;display:flex;flex-direction:column;gap:6px;
  /* The hero clips its children, so the card has to fit inside it: without a
     ceiling the source block runs past the bottom edge and is cut mid-line. */
  max-height:calc(100% - 24px);overflow:auto;scrollbar-width:thin;
  padding:9px 10px;border:1px solid var(--line-2);border-radius:4px;background:rgba(7,8,10,.94);backdrop-filter:blur(8px);
  box-shadow:0 18px 40px rgba(0,0,0,.55)}
.loom-toast{position:fixed;right:18px;bottom:16px;z-index:40;display:flex;align-items:center;gap:8px;max-width:520px}
.loom-drawer-scrim{position:fixed;inset:0;z-index:60;display:flex;justify-content:flex-end;background:rgba(3,4,7,.62);backdrop-filter:blur(2px)}
.loom-drawer{width:min(560px,94vw);height:100%;display:flex;flex-direction:column;background:var(--bg-0);
  border-left:1px solid var(--line-2);box-shadow:-30px 0 80px rgba(0,0,0,.6)}
.loom-drawer-head{display:flex;align-items:center;gap:8px;padding:9px 12px;border-bottom:1px solid var(--line)}
.loom-drawer-title{font-family:var(--mono);font-size:10px;letter-spacing:.3em;color:var(--ink-2)}
.loom-drawer-body{flex:1 1 auto;min-height:0;overflow:auto;padding:12px;display:flex;flex-direction:column;gap:10px}
.loom-tab{display:inline-flex;align-items:center;gap:5px}
.loom-path{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0}
.loom-arrow{color:var(--ink-3);font-size:10px}
.loom-cypher{min-height:88px;resize:vertical;font-family:var(--mono);font-size:11px;line-height:1.5}
.loom-copy{border:1px solid transparent;border-radius:3px;background:transparent;color:var(--ink-3);
  font-family:var(--mono);font-size:10px;letter-spacing:.12em;text-transform:uppercase;padding:1px 4px;cursor:pointer;
  opacity:0;transition:opacity .12s ease,color .12s ease}
.loom-project:hover .loom-copy,.loom-line:hover .loom-copy,.loom-line:focus-within .loom-copy,
.loom-foot .loom-copy,.loom-peek .loom-copy,.loom-copy:focus-visible{opacity:1}
.loom-copy:hover{color:var(--ink);border-color:var(--line-2)}
.loom-copy.is-copied{opacity:1;color:var(--success)}
.loom-copy.is-failed{opacity:1;color:var(--warning)}
.loom-hero-controls{position:absolute;left:12px;right:12px;top:10px;z-index:4;display:flex;align-items:center;gap:5px;flex-wrap:wrap;background:linear-gradient(180deg,rgba(7,8,10,.88),rgba(7,8,10,0));padding-bottom:8px}
.loom-filter{border:1px solid var(--line);background:rgba(7,8,10,.72);color:var(--ink-3);cursor:pointer;
  font-family:var(--mono);font-size:10px;letter-spacing:.1em;text-transform:uppercase;padding:3px 7px;border-radius:999px}
.loom-filter:hover{color:var(--ink);border-color:var(--line-2)}
.loom-filter.is-active{color:var(--ink);border-color:color-mix(in srgb,var(--accent-hi) 50%,transparent);background:color-mix(in srgb,var(--accent-hi) 8%,transparent)}
.loom-help-scrim{position:fixed;inset:0;z-index:70;display:flex;align-items:center;justify-content:center;
  background:rgba(3,4,7,.7);backdrop-filter:blur(3px)}
.loom-help{width:min(460px,92vw);display:flex;flex-direction:column;gap:10px;padding:14px 16px;border:1px solid var(--line-2);
  border-radius:5px;background:var(--bg-2);box-shadow:0 30px 80px rgba(0,0,0,.65)}
.loom-help-title{font-family:var(--mono);font-size:10px;letter-spacing:.3em;color:var(--ink)}
.loom-help-grid{display:flex;flex-direction:column;gap:6px}
.loom-help-row{display:flex;align-items:baseline;gap:10px;font-size:11px;color:var(--ink-2)}
.loom-help-row kbd{min-width:96px;font-family:var(--mono);font-size:10px;color:var(--ink);border:1px solid var(--line);
  border-radius:3px;padding:2px 6px;text-align:center;background:rgba(255,255,255,.03)}
.loom-help-foot{font-family:var(--mono);font-size:10px;color:var(--ink-3)}
@media (prefers-reduced-motion: reduce){
  .loom *, .loom *::before, .loom *::after{animation-duration:1ms !important;transition-duration:1ms !important}
}
`
