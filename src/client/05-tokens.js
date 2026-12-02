// Loom client — the visual language.
//
// One dark instrument panel: hairline rules on near-black, per-channel neon
// accents, tabular numerals, micro-labels in wide tracking. Surfaces borrow the
// harness theme tokens so the panel sits inside the shell; the accent colours
// are fixed data inks, the same way graph node kinds have fixed colours.

const ACCENTS = {
  magenta: '#ff2d95',
  cyan: '#22d3ee',
  violet: '#a78bfa',
  green: '#34d399',
  amber: '#f59e0b',
  lime: '#a3e635',
  red: '#f43f5e',
  white: '#e8edf5',
}

const LOOM_CSS = `
.loom{
  --ink:#e8edf5; --ink-2:#98a2b3; --ink-3:#78828f;
  --line:rgba(232,237,245,.09); --line-2:rgba(232,237,245,.16);
  --panel:#0b0d12; --panel-2:#0e1118; --raise:#12151d;
  --magenta:${ACCENTS.magenta}; --cyan:${ACCENTS.cyan}; --violet:${ACCENTS.violet};
  --green:${ACCENTS.green}; --amber:${ACCENTS.amber}; --lime:${ACCENTS.lime}; --red:${ACCENTS.red};
  --mono:ui-monospace,SFMono-Regular,"Cascadia Mono",Menlo,Consolas,monospace;
  height:100%; min-height:0; display:flex; flex-direction:column;
  background:
    radial-gradient(1200px 600px at 62% -10%, rgba(255,45,149,.10), transparent 60%),
    radial-gradient(900px 500px at 20% 110%, rgba(34,211,238,.06), transparent 60%),
    var(--dsw-alias-bg-base);
  color:var(--ink);
  font:12px/1.45 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;
  overflow:hidden;
}
.loom *, .loom *::before, .loom *::after{box-sizing:border-box}
.loom ::selection{background:rgba(255,45,149,.28)}
.loom-scroll{overflow:auto;scrollbar-width:thin;scrollbar-color:#232936 transparent}
.loom-scroll::-webkit-scrollbar{width:8px;height:8px}
.loom-scroll::-webkit-scrollbar-thumb{background:#232936;border-radius:8px}

/* ---------------------------------------------------------------- chrome --- */
.loom-top{flex:0 0 auto;display:flex;align-items:center;gap:18px;row-gap:8px;flex-wrap:wrap;padding:10px 16px;
  border-bottom:1px solid var(--line);background:linear-gradient(180deg,rgba(255,255,255,.03),transparent)}
.loom-word{display:flex;flex-direction:column;gap:1px;min-width:0}
.loom-word b{font-size:15px;letter-spacing:.34em;font-weight:700;
  background:linear-gradient(90deg,var(--magenta),#ff7ab8 45%,var(--cyan));
  -webkit-background-clip:text;background-clip:text;color:transparent;
  filter:drop-shadow(0 0 12px rgba(255,45,149,.45))}
.loom-word span{font-family:var(--mono);font-size:9.5px;letter-spacing:.18em;color:var(--ink-3);text-transform:uppercase}
.loom-kpis{margin-left:auto;display:flex;align-items:stretch;gap:0}
.loom-kpi{display:flex;flex-direction:column;gap:1px;padding:0 14px;border-left:1px solid var(--line);min-width:88px}
.loom-kpi:first-child{border-left:0}
.loom-kpi b{font-family:var(--mono);font-size:19px;line-height:1.1;font-weight:600;letter-spacing:-.01em;font-variant-numeric:tabular-nums}
.loom-kpi span{font-family:var(--mono);font-size:9px;letter-spacing:.16em;color:var(--ink-3);text-transform:uppercase}
.loom-kpi em{font-family:var(--mono);font-size:9px;font-style:normal;color:var(--ink-3)}
.loom-kpi.is-hot b{color:var(--magenta);text-shadow:0 0 16px rgba(255,45,149,.5)}
.loom-kpi.is-cool b{color:var(--cyan);text-shadow:0 0 16px rgba(34,211,238,.35)}

/* ---------------------------------------------------------------- layout --- */
.loom-main{flex:1 1 auto;min-height:0;display:grid;gap:12px;padding:12px 16px 18px;overflow:auto;
  grid-template-columns:minmax(232px,268px) minmax(0,1fr) minmax(232px,300px);
  grid-template-rows:minmax(280px,44vh) auto;grid-template-areas:"rail hero side" "rail cards side"}
.loom-rail{grid-area:rail;display:flex;flex-direction:column;gap:12px;min-height:0;overflow:auto;scrollbar-width:thin}
.loom-rail > *,.loom-side > *{flex:0 0 auto}
.loom-hero{grid-area:hero;position:relative;min-height:0;border:1px solid var(--line);border-radius:4px;
  background:radial-gradient(circle at 50% 46%,rgba(255,45,149,.07),transparent 55%),#07080b;overflow:hidden}
.loom-stage{position:absolute;inset:0}
.loom-side{grid-area:side;display:flex;flex-direction:column;gap:12px;min-height:0;overflow:auto;scrollbar-width:thin}
.loom-cards{grid-area:cards;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;align-items:start}

/* ---------------------------------------------------------------- panels --- */
.loom-panel{display:flex;flex-direction:column;min-width:0;border:1px solid var(--line);border-radius:4px;
  background:linear-gradient(180deg,var(--panel-2),var(--panel));position:relative}
.loom-panel::before{content:"";position:absolute;inset:0 0 auto 0;height:1px;
  background:linear-gradient(90deg,var(--accent,transparent),transparent 55%);opacity:.75}
.loom-panel-head{display:flex;align-items:center;gap:8px;padding:8px 10px 7px;border-bottom:1px solid var(--line)}
.loom-panel-head b{font-family:var(--mono);font-size:9.5px;letter-spacing:.16em;text-transform:uppercase;font-weight:600}
.loom-panel-head .loom-sq{width:6px;height:6px;background:var(--accent);box-shadow:0 0 10px var(--accent);flex:0 0 auto}
.loom-panel-head .loom-count{margin-left:auto;font-family:var(--mono);font-size:9.5px;color:var(--ink-3);letter-spacing:.08em}
.loom-panel-body{padding:10px;display:flex;flex-direction:column;gap:8px;min-width:0}
.loom-panel-body.tight{padding:6px 8px}
.loom-panel-body.flush{padding:0}

/* ------------------------------------------------------------------ type --- */
.loom-label{font-family:var(--mono);font-size:9px;letter-spacing:.14em;text-transform:uppercase;color:var(--ink-3)}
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
.loom-btn:hover{border-color:rgba(255,255,255,.28);background:rgba(255,255,255,.06)}
.loom-btn:active{transform:translateY(1px)}
.loom-btn:disabled{opacity:.38;cursor:not-allowed}
.loom-btn:focus-visible{outline:1px solid rgba(34,211,238,.8);outline-offset:1px}
.loom-btn.is-primary{border-color:rgba(255,45,149,.55);background:rgba(255,45,149,.12);color:#ffd9ea;
  box-shadow:0 0 14px rgba(255,45,149,.18)}
.loom-btn.is-primary:hover{background:rgba(255,45,149,.2)}
.loom-btn.is-ghost{border-color:transparent;background:transparent;color:var(--ink-2)}
.loom-btn.is-danger{border-color:rgba(244,63,94,.4);color:#ffb3c0}
.loom-input{width:100%;height:26px;padding:0 8px;border-radius:3px;border:1px solid var(--line-2);
  background:#07090d;color:var(--ink);font-family:var(--mono);font-size:11px}
.loom-input:focus{outline:none;border-color:rgba(34,211,238,.6);box-shadow:0 0 0 1px rgba(34,211,238,.25)}
.loom-input::placeholder{color:#4b5563}
textarea.loom-input{height:auto;padding:7px 8px;resize:vertical;line-height:1.5}
.loom-field{display:flex;flex-direction:column;gap:4px;min-width:0}
.loom-field-error{font-family:var(--mono);font-size:10px;color:#ffb3c0;line-height:1.4}
.loom-select{height:26px;padding:0 6px;border-radius:3px;border:1px solid var(--line-2);background:#07090d;
  color:var(--ink);font-family:var(--mono);font-size:10.5px}
.loom-check{display:flex;align-items:flex-start;gap:7px;cursor:pointer;font-size:11px;color:var(--ink-2)}
.loom-check input{margin:2px 0 0;accent-color:var(--magenta)}

/* ------------------------------------------------------------------ data --- */
.loom-pill{display:inline-flex;align-items:center;gap:5px;height:19px;padding:0 7px;border-radius:999px;
  border:1px solid var(--line-2);font-family:var(--mono);font-size:9.5px;letter-spacing:.06em;
  color:var(--ink-2);background:rgba(255,255,255,.02);white-space:nowrap;max-width:100%}
.loom-pill.is-hot{border-color:rgba(255,45,149,.5);color:#ffc7de;background:rgba(255,45,149,.08)}
.loom-pill.is-cool{border-color:rgba(34,211,238,.45);color:#b6f1fb;background:rgba(34,211,238,.06)}
.loom-pill.is-good{border-color:rgba(52,211,153,.45);color:#b8f5df;background:rgba(52,211,153,.06)}
.loom-pill.is-warn{border-color:rgba(245,158,11,.45);color:#ffd9a3;background:rgba(245,158,11,.07)}
.loom-pill button{all:unset;cursor:pointer;display:inline-flex}
.loom-dot{width:5px;height:5px;border-radius:50%;background:var(--ink-3);flex:0 0 auto}
.loom-dot.is-hot{background:var(--magenta);box-shadow:0 0 8px var(--magenta)}
.loom-dot.is-cool{background:var(--cyan);box-shadow:0 0 8px var(--cyan)}
.loom-dot.is-good{background:var(--green);box-shadow:0 0 8px var(--green)}
.loom-dot.is-warn{background:var(--amber);box-shadow:0 0 8px var(--amber)}
.loom-spark{display:flex;align-items:flex-end;gap:1.5px;height:26px}
.loom-spark i{flex:1 1 auto;min-width:1px;background:linear-gradient(180deg,var(--magenta),rgba(255,45,149,.15));border-radius:1px 1px 0 0;opacity:.85}
.loom-meter{height:3px;background:rgba(255,255,255,.06);border-radius:2px;overflow:hidden}
.loom-meter i{display:block;height:100%;background:var(--cyan);box-shadow:0 0 8px rgba(34,211,238,.6)}
.loom-list{display:flex;flex-direction:column}
.loom-line{display:flex;align-items:center;gap:8px;padding:5px 0;border-top:1px solid var(--line);min-width:0}
.loom-line:first-child{border-top:0}
.loom-line[role=button]{cursor:pointer}
.loom-line[role=button]:hover{background:rgba(255,255,255,.025)}
.loom-line.is-selected{background:rgba(255,45,149,.07)}
.loom-code{margin:0;padding:8px 9px;max-height:230px;overflow:auto;border-top:1px solid var(--line);
  background:#06070a;font-family:var(--mono);font-size:10.5px;line-height:1.55;color:#c7d2e0;white-space:pre}
.loom-empty{display:flex;flex-direction:column;align-items:flex-start;gap:4px;padding:10px 0;color:var(--ink-3);font-size:11px}
.loom-empty b{color:var(--ink-2);font-weight:600;font-size:11.5px}
.loom-error{border:1px solid rgba(244,63,94,.45);background:rgba(244,63,94,.07);color:#ffb3c0;
  border-radius:3px;padding:6px 8px;font-family:var(--mono);font-size:10.5px;line-height:1.45}

/* ------------------------------------------------------------------ hero --- */
.loom-hero canvas{position:absolute;inset:0;width:100%;height:100%;display:block;cursor:grab}
.loom-hero canvas:active{cursor:grabbing}
.loom-hero canvas:focus-visible{outline:1px solid rgba(34,211,238,.7);outline-offset:-3px}
.loom-hero-hud{position:absolute;inset:0;pointer-events:none;display:flex;flex-direction:column;justify-content:flex-end;gap:6px;padding:12px 12px 10px}
.loom-hero-hud .loom-row{pointer-events:auto}
.loom-hero-title{display:flex;flex-direction:column;gap:2px}
.loom-hero-title b{font-family:var(--mono);font-size:10px;letter-spacing:.22em;color:var(--ink-2);text-transform:uppercase}
.loom-hero-title span{font-family:var(--mono);font-size:9px;color:var(--ink-3);letter-spacing:.1em}
.loom-chip{position:absolute;transform:translate(-50%,-50%);display:flex;align-items:center;gap:7px;
  padding:5px 9px;border-radius:3px;border:1px solid var(--line-2);background:rgba(9,11,16,.86);
  backdrop-filter:blur(6px);font-family:var(--mono);font-size:9.5px;letter-spacing:.1em;text-transform:uppercase;
  color:var(--ink);cursor:pointer;pointer-events:auto;transition:border-color 120ms ease,box-shadow 120ms ease}
.loom-chip::after{content:"";position:absolute;left:50%;bottom:-7px;width:1px;height:7px;background:var(--line-2)}
.loom-chip:hover{border-color:var(--accent);box-shadow:0 0 18px color-mix(in srgb,var(--accent) 35%,transparent)}
.loom-chip i{width:5px;height:5px;border-radius:50%;background:var(--accent);box-shadow:0 0 9px var(--accent)}
.loom-hero-legend{display:flex;flex-wrap:wrap;gap:10px}
.loom-hero-legend span{display:inline-flex;align-items:center;gap:5px;font-family:var(--mono);font-size:9px;
  letter-spacing:.1em;color:var(--ink-3);text-transform:uppercase}
.loom-hero-legend i{width:4px;height:4px;border-radius:50%;background:currentColor;box-shadow:0 0 8px currentColor}
.loom-hero-selected{font-family:var(--mono);font-size:9.5px;letter-spacing:.1em;color:var(--ink-2);text-transform:uppercase}
.loom-hero-selected b{color:#fff;text-transform:none;font-size:11px;letter-spacing:0}
.loom-hero-hint{font-family:var(--mono);font-size:9px;color:var(--ink-3);letter-spacing:.08em}
.loom-hero-state{font-family:var(--mono);font-size:9px;letter-spacing:.12em;text-transform:uppercase;color:var(--ink-3)}
.loom-hero-state.is-on{color:var(--mint)}
.loom-hero-state.is-hot{color:var(--magenta)}
.loom-hero-hint.is-end{margin-left:auto}
.loom-chip.is-selected{background:rgba(255,255,255,.10);border-color:rgba(255,255,255,.55);color:#fff;font-weight:600}
.loom-chip.is-selected em{color:#fff !important}
.loom-health{display:flex;flex-direction:column;gap:5px}
.loom-health-row{display:flex;align-items:center;gap:7px;padding:3px 0;border-bottom:1px solid rgba(255,255,255,.04);cursor:help}
.loom-health-row:last-of-type{border-bottom:0}
.loom-health-label{font-family:var(--mono);font-size:10px;color:var(--ink-2);letter-spacing:.02em}
.loom-health-detail summary{cursor:pointer;font-family:var(--mono);font-size:9px;color:var(--ink-3);letter-spacing:.08em;text-transform:uppercase;padding:2px 0}
.loom-health-detail ul{margin:2px 0 4px;padding-left:14px;max-height:86px;overflow:auto}
.loom-health-detail li{font-family:var(--mono);font-size:9px;color:var(--ink-3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.loom-hint-line{font-family:var(--mono);font-size:9px;color:var(--ink-3);line-height:1.5}
.loom-count[title]{cursor:help}
.loom-hero-fallback{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:var(--ink-3);font-family:var(--mono);font-size:10px}
.loom-hero-fallback canvas{position:absolute;inset:0}

/* ------------------------------------------------------------------ misc --- */
.loom-preview{border:1px solid var(--line);border-radius:3px;padding:7px 8px;display:flex;flex-direction:column;gap:5px;background:rgba(255,255,255,.015)}
.loom-preview.is-blocked{border-color:rgba(244,63,94,.4)}
.loom-preview.is-ok{border-color:rgba(52,211,153,.3)}
.loom-preview ul{margin:0;padding-left:13px;font-size:10.5px;color:var(--ink-2);display:flex;flex-direction:column;gap:2px}
.loom-table{width:100%;border-collapse:collapse;font-family:var(--mono);font-size:10.5px}
.loom-table th{text-align:left;font-weight:500;color:var(--ink-3);font-size:9px;letter-spacing:.12em;text-transform:uppercase;
  padding:5px 8px;border-bottom:1px solid var(--line);position:sticky;top:0;background:var(--panel-2)}
.loom-table td{padding:4px 8px;border-bottom:1px solid rgba(232,237,245,.05);max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.loom-table-wrap{max-height:200px;overflow:auto}
.loom-foot{flex:0 0 auto;display:flex;align-items:center;gap:10px;flex-wrap:wrap;row-gap:4px;padding:5px 16px;border-top:1px solid var(--line);
  font-family:var(--mono);font-size:9.5px;letter-spacing:.06em;color:var(--ink-3)}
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
.loom-step em{margin-left:auto;font-style:normal;color:var(--ink-3);font-size:9.5px}
.loom-check{display:inline-flex;align-items:center;justify-content:center;width:12px;height:12px;border-radius:2px;
  border:1px solid var(--line-2);color:transparent;font-size:9px;line-height:1;font-style:normal}
.loom-check.is-done{border-color:rgba(52,211,153,.5);color:var(--green);background:rgba(52,211,153,.1)}
.loom-prompt{font-family:var(--mono);font-size:13px;color:var(--cyan);line-height:1}
.loom-kind{display:inline-flex;align-items:center;justify-content:center;width:14px;height:14px;border-radius:2px;
  border:1px solid color-mix(in srgb,var(--accent) 45%,transparent);color:var(--accent);background:color-mix(in srgb,var(--accent) 12%,transparent);
  font-family:var(--mono);font-size:8.5px;font-style:normal;flex:0 0 auto}
.loom-rose{display:flex;flex-direction:column;gap:5px}
.loom-rose-row{display:grid;grid-template-columns:64px 1fr 38px 30px;align-items:center;gap:7px;font-family:var(--mono);font-size:9.5px;color:var(--ink-2)}
.loom-rose-label{text-transform:uppercase;letter-spacing:.08em;font-size:9px;color:var(--ink-3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.loom-rose-bar{height:3px;border-radius:2px;min-width:2px;opacity:.9}
.loom-rose-row b{font-weight:500;color:var(--ink)}
.loom-rose-row em{font-style:normal;color:var(--ink-3);text-align:right}
.loom-projects{display:flex;flex-direction:column;gap:1px}
.loom-project{display:flex;flex-direction:column;gap:2px;padding:6px 8px;border-radius:3px;cursor:pointer;border:1px solid transparent;min-width:0}
.loom-project:hover{background:rgba(255,255,255,.03)}
.loom-project.is-active{border-color:rgba(255,45,149,.35);background:rgba(255,45,149,.07)}
.loom-project b{font-size:11.5px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.loom-project span{font-family:var(--mono);font-size:9px;color:var(--ink-3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.loom-hero-big{display:flex;flex-direction:column;gap:1px}
.loom-hero-big b{font-family:var(--mono);font-size:26px;line-height:1.05;letter-spacing:-.02em;font-variant-numeric:tabular-nums}
.loom-hero-big span{font-family:var(--mono);font-size:9px;letter-spacing:.18em;text-transform:uppercase;color:var(--ink-3)}
.loom-split{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.loom-tag{font-family:var(--mono);font-size:9px;letter-spacing:.1em;text-transform:uppercase;color:var(--ink-3)}
.loom-warn{border:1px solid rgba(245,158,11,.4);background:rgba(245,158,11,.06);color:#ffd9a3;border-radius:3px;padding:6px 8px;font-size:10.5px;line-height:1.45}
@keyframes loom-pulse{0%,100%{opacity:.55}50%{opacity:1}}
.loom-live{display:inline-flex;align-items:center;gap:5px;font-family:var(--mono);font-size:9px;letter-spacing:.14em;text-transform:uppercase;color:var(--green)}
.loom-live i{width:5px;height:5px;border-radius:50%;background:var(--green);box-shadow:0 0 10px var(--green);animation:loom-pulse 1.6s ease-in-out infinite}
.loom-tabs{display:flex;gap:2px;border-bottom:1px solid var(--line);padding:0 10px}
.loom-tab{border:0;background:transparent;color:var(--ink-3);font-family:var(--mono);font-size:9.5px;letter-spacing:.14em;
  text-transform:uppercase;padding:7px 8px;cursor:pointer;border-bottom:1px solid transparent;margin-bottom:-1px}
.loom-tab.is-active{color:var(--ink);border-bottom-color:var(--magenta)}
.loom-boot{height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;
  font-family:var(--mono);font-size:11px;color:var(--ink-2);text-align:center;padding:24px}
.loom-boot b{font-size:22px;letter-spacing:.42em;color:transparent;background:linear-gradient(90deg,var(--magenta),var(--cyan));
  -webkit-background-clip:text;background-clip:text;filter:drop-shadow(0 0 14px rgba(255,45,149,.5))}
.loom-peek{position:absolute;right:12px;bottom:12px;width:min(390px,70%);z-index:3;display:flex;flex-direction:column;gap:6px;
  padding:9px 10px;border:1px solid var(--line-2);border-radius:4px;background:rgba(8,10,14,.94);backdrop-filter:blur(8px);
  box-shadow:0 18px 40px rgba(0,0,0,.55)}
.loom-toast{position:fixed;right:18px;bottom:16px;z-index:40;display:flex;align-items:center;gap:8px;max-width:520px}
.loom-drawer-scrim{position:fixed;inset:0;z-index:60;display:flex;justify-content:flex-end;background:rgba(3,4,7,.62);backdrop-filter:blur(2px)}
.loom-drawer{width:min(560px,94vw);height:100%;display:flex;flex-direction:column;background:#080a0f;
  border-left:1px solid var(--line-2);box-shadow:-30px 0 80px rgba(0,0,0,.6)}
.loom-drawer-head{display:flex;align-items:center;gap:8px;padding:9px 12px;border-bottom:1px solid var(--line)}
.loom-drawer-title{font-family:var(--mono);font-size:10px;letter-spacing:.3em;color:var(--ink-2)}
.loom-drawer-body{flex:1 1 auto;min-height:0;overflow:auto;padding:12px;display:flex;flex-direction:column;gap:10px}
.loom-tab{display:inline-flex;align-items:center;gap:5px}
.loom-path{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0}
.loom-arrow{color:var(--ink-3);font-size:10px}
.loom-cypher{min-height:88px;resize:vertical;font-family:var(--mono);font-size:11px;line-height:1.5}
.loom-copy{border:1px solid transparent;border-radius:3px;background:transparent;color:var(--ink-3);
  font-family:var(--mono);font-size:8.5px;letter-spacing:.12em;text-transform:uppercase;padding:1px 4px;cursor:pointer;
  opacity:0;transition:opacity .12s ease,color .12s ease}
.loom-project:hover .loom-copy,.loom-line:hover .loom-copy,.loom-line:focus-within .loom-copy,
.loom-foot .loom-copy,.loom-peek .loom-copy,.loom-copy:focus-visible{opacity:1}
.loom-copy:hover{color:var(--ink);border-color:var(--line-2)}
.loom-copy.is-copied{opacity:1;color:var(--green)}
.loom-copy.is-failed{opacity:1;color:var(--amber)}
.loom-hero-controls{position:absolute;left:12px;right:12px;top:10px;z-index:4;display:flex;align-items:center;gap:5px;flex-wrap:wrap;background:linear-gradient(180deg,rgba(7,8,11,.88),rgba(7,8,11,0));padding-bottom:8px}
.loom-filter{border:1px solid var(--line);background:rgba(8,10,14,.72);color:var(--ink-3);cursor:pointer;
  font-family:var(--mono);font-size:8.5px;letter-spacing:.1em;text-transform:uppercase;padding:3px 7px;border-radius:999px}
.loom-filter:hover{color:var(--ink);border-color:var(--line-2)}
.loom-filter.is-active{color:var(--ink);border-color:rgba(34,211,238,.5);background:rgba(34,211,238,.08)}
.loom-help-scrim{position:fixed;inset:0;z-index:70;display:flex;align-items:center;justify-content:center;
  background:rgba(3,4,7,.7);backdrop-filter:blur(3px)}
.loom-help{width:min(460px,92vw);display:flex;flex-direction:column;gap:10px;padding:14px 16px;border:1px solid var(--line-2);
  border-radius:5px;background:#0a0d13;box-shadow:0 30px 80px rgba(0,0,0,.65)}
.loom-help-title{font-family:var(--mono);font-size:10px;letter-spacing:.3em;color:var(--ink)}
.loom-help-grid{display:flex;flex-direction:column;gap:6px}
.loom-help-row{display:flex;align-items:baseline;gap:10px;font-size:11px;color:var(--ink-2)}
.loom-help-row kbd{min-width:96px;font-family:var(--mono);font-size:9.5px;color:var(--ink);border:1px solid var(--line);
  border-radius:3px;padding:2px 6px;text-align:center;background:rgba(255,255,255,.03)}
.loom-help-foot{font-family:var(--mono);font-size:9px;color:var(--ink-3)}
@media (prefers-reduced-motion: reduce){
  .loom *, .loom *::before, .loom *::after{animation-duration:1ms !important;transition-duration:1ms !important}
}
`
