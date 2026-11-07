// Styles for the later views (search, trace, architecture, graph, schema, ADR).
// Appended to BASE_CSS at injection time; same rules apply: theme tokens only.

const VIEW_CSS = `
.dsh-loom-list-row.is-selected { background: var(--dsw-alias-bg-layer-2); outline: 1px solid var(--dsw-alias-border-l2); }
.dsh-loom-code { margin: 6px 0 0; padding: 10px 12px; max-height: 340px; overflow: auto; border-radius: 8px;
  background: var(--dsw-alias-bg-layer-1); border: 1px solid var(--dsw-alias-border-l1);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; line-height: 1.55;
  color: var(--dsw-alias-label-primary); white-space: pre; }
.dsh-loom-code-input { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; resize: vertical; }
.dsh-loom-table-wrap { overflow: auto; max-height: 320px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; }
.dsh-loom-table { border-collapse: collapse; width: 100%; font-size: 12px; }
.dsh-loom-table th, .dsh-loom-table td { text-align: left; padding: 5px 8px; border-bottom: 1px solid var(--dsw-alias-border-l1);
  white-space: nowrap; max-width: 360px; overflow: hidden; text-overflow: ellipsis; }
.dsh-loom-table th { position: sticky; top: 0; background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-secondary); font-weight: 600; }
.dsh-loom-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.dsh-loom-chip { display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px; border-radius: 999px; font-size: 11px;
  border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-secondary); }
.dsh-loom-chip b { color: var(--dsw-alias-label-primary); font-weight: 600; }
.dsh-loom-bar { height: 4px; border-radius: 999px; background: var(--dsw-alias-bg-layer-2); overflow: hidden; }
.dsh-loom-bar-fill { height: 100%; background: var(--dsw-alias-label-secondary); }
.dsh-loom-bar-fill.is-brand { background: var(--dsw-alias-brand-primary); }
.dsh-loom-field { display: flex; flex-direction: column; gap: 4px; margin-bottom: 8px; }
.dsh-loom-svg { width: 100%; height: auto; max-height: 60vh; border-radius: 10px;
  background: var(--dsw-alias-bg-layer-1); border: 1px solid var(--dsw-alias-border-l1); }
.dsh-loom-graph-wrap { position: relative; margin-top: 8px; }
.dsh-loom-graph-canvas { display: block; width: 100%; height: 520px; max-height: 60vh; border-radius: 10px;
  background: var(--dsw-alias-bg-layer-1); border: 1px solid var(--dsw-alias-border-l1); cursor: grab; touch-action: none; }
.dsh-loom-graph-canvas:active { cursor: grabbing; }
.dsh-loom-graph-canvas:focus-visible { outline: 1px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.dsh-loom-graph-tools { position: absolute; top: 8px; right: 8px; display: flex; align-items: center; gap: 4px; }
.dsh-loom-graph-tool { min-width: 26px; height: 24px; padding: 0 7px; border-radius: 6px; font: inherit; font-size: 12px; line-height: 1;
  border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); cursor: pointer; }
.dsh-loom-graph-tool:hover { border-color: var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-overlay); }
.dsh-loom-graph-zoom { padding: 0 6px; font-size: 11px; color: var(--dsw-alias-label-secondary); font-variant-numeric: tabular-nums; }
.dsh-loom-graph-note { padding: 6px 2px 0; font-size: 11px; color: var(--dsw-alias-label-secondary); }
`
