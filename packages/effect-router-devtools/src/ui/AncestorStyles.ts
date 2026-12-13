export const ancestorStyles = `
.insp-body, .xray-card {
  container: element-inspector / inline-size;
  --inspector-inset: 18px;
  --preview: var(--k-cache);
  --local: var(--k-action);
  display: flex; flex-direction: column; gap: 16px;
  padding: 18px var(--inspector-inset); min-width: 0;
}
.xray-card { --inspector-inset: 12px; padding-block: 10px; gap: 12px; }
.xray-details { display: contents; }
.el-tag-pill { flex: none; padding: 4px 7px; font-weight: 500; border-color: transparent; }
.el-picked, .anc-toggle, .anc-shortcuts > span, .anc-locate button, .anc-key, .anc-preview,
.mount-name, .mount-position, .mount-key, .mount-state {
  display: inline-flex; align-items: center; gap: 6px;
}
.el-picked { flex: none; margin-left: auto; color: var(--text-2); }
.ancestors { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; }
.anc-header, .anc-shortcuts, .anc-locate, .mount-row {
  display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px;
}
.anc-toggle, .anc-locate button {
  padding: 0; border: 0; background: transparent; cursor: pointer; color: var(--text);
  font: 500 12px/1.4 var(--sans); min-height: 24px; gap: 8px; border-radius: 5px;
}
.anc-toggle .ui-switch { width: 28px; height: 17px; }
.anc-toggle[aria-checked=true] .ui-switch { background: var(--accent); border-color: var(--accent); }
.anc-toggle[aria-checked=true] [data-slot=thumb] { background: var(--bg); transform: translateX(10px); }
.ancestors .anc-tree {
  background: var(--bg); border: 1px solid var(--line); border-radius: 7px; padding: 4px; gap: 1px;
}
.anc-row {
  min-height: 36px; padding: 5px 9px; padding-inline-start: calc(9px + min(18cqi, var(--depth) * 14px));
  border-radius: 5px; gap: 7px; min-width: 0; color: var(--text); font-size: 12px;
}
.anc-row.on { background: #8ab4ff29; color: var(--accent); border-color: transparent; }
.anc-row.preview { background: #6fd6e821; color: var(--preview); border-color: var(--preview); }
.ancestors :focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.anc-row.preview:focus-visible { outline-color: var(--preview); }
.anc-row svg, .mount-identity svg { display: block; flex: none; }
.anc-branch { color: var(--text-2); }
.anc-name, .anc-key > span, .anc-kind {
  min-width: 0; white-space: nowrap; text-overflow: ellipsis; overflow: hidden; cursor: inherit;
}
.anc-name { font-weight: 500; }
.anc-row .anc-kind, .anc-row.on .anc-kind {
  background: none; border: 0; color: var(--text-2); padding: 0; font: 11px/1.25 var(--sans);
}
.anc-row .anc-hint { margin-left: 0; color: var(--text-2); }
.anc-key, .anc-state { flex: none; font: 11px/1.25 var(--mono); padding: 4px 7px; border-radius: 5px; }
.anc-key { max-width: max(74px, 23cqi); color: var(--good); background: #7fd3a026; gap: 4px; }
.anc-key svg { width: 12px; height: 12px; }
.anc-state { color: var(--local); background: #c9a3ff29; }
.anc-selection, .anc-preview { margin-left: auto; flex: none; }
.anc-preview { font: 500 11px/1.3 var(--sans); }
.anc-shortcuts { color: var(--text-2); font-size: 11.5px; }
.anc-shortcuts kbd {
  padding: 3px 5px; border: 1px solid var(--line-strong); border-radius: 4px;
  background: var(--raised); font: 10.5px/1.25 var(--mono); color: var(--text);
}
.anc-locate { overflow-wrap: anywhere; }
.anc-locate strong { font: 500 12px var(--mono); color: var(--accent); margin-right: 2px; }
.anc-locate [aria-hidden=true] { margin-right: 6px; color: var(--accent); font-size: 14px; }
.anc-locate button {
  color: var(--accent); background: var(--wash-accent); padding: 5px 10px;
  border-radius: 6px; border: 1px solid #8ab4ff55;
}
.anc-locate button:hover { background: #8ab4ff33; }
.insp-body .xray-sec, .xray-card .xray-sec {
  margin-inline: calc(-1 * var(--inspector-inset)); padding: 18px var(--inspector-inset) 2px; gap: 13px;
}
.xray-sec-title { color: var(--text-2); font-size: 10.5px; font-weight: 500; }
.anc-source .xray-sec-sub { margin: 0 auto 0 6px; color: var(--text); font-size: 11.5px; overflow-wrap: anywhere; }
.anc-source .kv-grid { grid-template-columns: minmax(55px, 20%) minmax(0, 1fr); row-gap: 8px; font-size: 11.5px; }
.anc-source .kv-k { color: var(--text-2); font: 12px/1.4 var(--sans); }
.mount-state { margin-left: auto; color: var(--text-2); }
.mount-state[data-local=true] { color: var(--local); font-weight: 500; }
.mount-state[data-local=true]::before { content: ""; width: 6px; height: 6px; background: currentColor; border-radius: 50%; }
.mount-row { color: var(--text-2); font: 13px/1.35 var(--sans); }
.mount-name, .mount-key, .mount-position { color: var(--text); font: 500 12.5px/1.4 var(--mono); overflow-wrap: anywhere; }
.mount-name { color: var(--accent); }
.mount-key { color: var(--good); }
.mount-position::before { content: "#"; }
.mount-tip { display: flex; align-items: flex-start; gap: 9px; margin: 8px 0; font-size: 12px; color: var(--text-2); }
.mount-tip svg { color: var(--warn); margin-top: 2px; }
.xray-sec .data-table { gap: 6px; background: transparent; border: none; border-radius: 0; }
.xray-sec .data-row {
  grid-template-columns: minmax(0,23%) minmax(0,1fr) minmax(12%,auto); padding: 4px 0; border: 0;
}
.xray-sec .data-k { color: var(--k-cache); font-size: 11.5px; overflow-wrap: anywhere; white-space: normal; }
.xray-sec .data-type { justify-content: flex-end; color: var(--text-2); font-size: 10.5px; }
.xray-sec .prop-in { min-width: 0; height: 28px; border-color: var(--line-strong); background: var(--bg); }
.xray-sec .prop-in[type=text] { color: var(--good); }
.xray-sec .prop-in:focus { border-color: var(--accent); }
/* Keep one scrolling card so a new pick reveals both the tree and the selection. */
@container drawer (min-width: 900px) {
  .xray-card:has(.ancestors) {
    display: grid; grid-template-columns: minmax(365px, min(39%, 560px)) minmax(0, 1fr);
    align-items: start; align-content: start; gap: 6px 16px; overflow-anchor: none;
  }
  .xray-card .el-head { grid-column: 1 / -1; }
  .xray-card .ancestors {
    position: sticky; top: 0; container: element-inspector / inline-size; gap: 6px;
  }
  .xray-card .anc-row { min-height: 25px; padding-block: 2px; }
  .xray-card .anc-key, .xray-card .anc-state { padding-block: 2px; }
  .xray-card .anc-locate button { padding-block: 3px; }
  .xray-card .ancestors + .xray-details {
    display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px 18px; align-items: start;
    border-left: 1px solid var(--line); padding-left: 16px;
  }
  .xray-card .xray-sec { margin: 0; padding: 10px 0 0; gap: 8px; }
  .xray-card .xray-sec:first-child { border-top: 0; padding-top: 0; }
  .xray-card .mount-tip { margin: 0; }
  .xray-card .data-table { gap: 0; }
}
@container drawer (min-width: 1200px) {
  .xray-card .ancestors + .xray-details:has(.anc-source + .mount-identity) {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .xray-card .anc-source + .mount-identity { border-top: 0; padding-top: 0; }
  .xray-card .xray-sec:nth-child(odd):not(:has(+ .xray-sec)),
  .xray-card .xray-footer, .xray-card .impact-note { grid-column: 1 / -1; }
}
.detail-col .ui-tabs-root.inspector { container: inspector-pane / inline-size; }
@container inspector-pane (max-width: 235px) {
  .ui-tabs-list-insp, .insp-tabs { padding-inline: 3px; }
  .insp-tab { padding-inline: 3px; }
  .insp-tab svg { display: none !important; }
}
@container element-inspector (max-width: 380px) {
  .anc-row { gap: 5px; padding-inline: 6px; padding-inline-start: calc(6px + min(12cqi, var(--depth) * 8px)); }
  .anc-preview > span { display: none; }
  .anc-key, .anc-state { padding: 3px 5px; }
}
@container element-inspector (max-width: 310px) {
  .anc-kind, .anc-branch, .el-picked { display: none; }
  .anc-shortcuts { gap: 4px; font-size: 10.5px; }
  .anc-shortcuts > span { gap: 3px; }
  .anc-shortcuts kbd { padding-inline: 3px; }
}
@container element-inspector (max-width: 225px) {
  .anc-row { flex-wrap: wrap; padding-left: calc(4px + min(10cqi, var(--depth) * 5px)); }
  .anc-key { max-width: min(80%, max(74px, 48cqi)); }
  .xray-sec .data-row { grid-template-columns: minmax(0,1fr) auto; gap: 4px; }
  .xray-sec .data-type { grid-area: 1 / 2; }
  .xray-sec .data-row > :nth-child(2) { grid-area: 2 / 1 / 3 / -1; }
}
`
