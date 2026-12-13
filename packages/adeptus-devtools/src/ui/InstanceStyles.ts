export const instanceStyles = `
.ui-tabs-list-dock { overflow-x: auto; }
.ui-tabs-list-dock .tab { flex-shrink: 0; }
.ui-tabs-list-rail { overflow-y: auto; }
.instance-view { container-type: inline-size; }
.instance-tools, .instance-summary, .instance-row, .instance-counts { display: flex; align-items: center; gap: 12px; }
.instance-tools {
  position: sticky; top: 0; z-index: 1; padding: 12px 16px;
  background: var(--surface); border-bottom: 1px solid var(--line);
}
.instance-tools .search-box { flex: 1; min-width: 0; }
.instance-tools button { display: inline-flex; align-items: center; gap: 8px; }
.instance-summary { flex-wrap: wrap; padding: 16px 20px; color: var(--text-2); }
.instance-summary strong { color: var(--text); font-size: 14px; }
.instance-screen { margin-right: auto; }
.instance-tree { padding: 0 14px 20px; }
.instance-row { min-height: 46px; padding: 8px; gap: 8px; border-bottom: 1px solid var(--line); }
.instance-row:hover, .instance-node:focus-visible > .instance-row { background: var(--wash-accent); }
.instance-node[aria-expanded] > .instance-row { cursor: pointer; }
.instance-node:focus-visible { outline: none; }
.instance-node:focus-visible > .instance-row { outline: 1px solid var(--accent); }
.instance-group { margin-left: 15px; padding-left: 7px; border-left: 1px solid var(--line-strong); }
.instance-arrow { flex: 0 0 14px; color: var(--text-2); }
.instance-node[aria-expanded=true] > .instance-row .instance-arrow svg { transform: rotate(90deg); }
.instance-info { min-width: 0; flex: 1; font: 12px var(--mono); }
.instance-info label { display: flex; align-items: baseline; gap: 10px; cursor: inherit; }
.instance-name, .instance-meta { white-space: nowrap; text-overflow: ellipsis; overflow: hidden; }
.instance-meta { margin-top: 5px; color: var(--text-2); font-size: 11px; }
.instance-kind { color: var(--xray-layout); }
[data-kind=component] > .instance-row .instance-kind { color: var(--cmp-a); }
[data-kind=scope] > .instance-row .instance-kind { color: var(--k-decode); }
[data-kind=stream] > .instance-row .instance-kind { color: var(--xray-stream); }
.instance-counts { flex-wrap: wrap; justify-content: flex-end; max-width: 56%; color: var(--text-2); font: 11px var(--mono); }
.instance-fail, .instance-screen[data-state=Failed] { color: var(--bad); }
.instance-warn { color: var(--warn); }
.instance-ready { color: var(--good); }
@container (max-width: 650px) {
  .instance-tree { padding-inline: 6px; }
  .instance-group { margin-left: 7px; padding-left: 2px; }
  .instance-row { flex-wrap: wrap; }
  .instance-counts:not(:empty) { order: 3; max-width: none; width: 100%; padding-left: 22px; justify-content: flex-start; gap: 8px; }
  .instance-summary { padding: 12px; }
}
`
