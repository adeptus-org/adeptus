export const timelineStyles = `
.timeline-milestones, .gap-list {
  display: flex; flex-wrap: wrap; align-items: center; gap: 5px 14px;
  padding: 10px var(--gutter); font: 11px/1.4 var(--mono); color: var(--text-2); border-bottom: 1px solid var(--line);
}
.measurement-scope { font: 12px/1.5 var(--sans); color: var(--text-2); margin: 6px 0 9px; }
.server-phases {
  container: server-timing / inline-size;
  margin: 14px 0; padding: 12px 0; border-block: 1px solid var(--line); min-width: 0;
}
.server-heading {
  display: flex; align-items: baseline; justify-content: space-between; gap: 8px;
  color: var(--k-action); font: 13px/1.4 var(--sans);
}
.server-phase {
  display: grid; grid-template-columns: minmax(0, 33%) minmax(0, 1fr) 9ch;
  gap: 10px; padding-block: 4px; align-items: center; font: 12px/1.35 var(--mono);
}
.server-name { color: var(--text); font-family: var(--sans); overflow-wrap: anywhere; }
.server-time { font-family: var(--mono); font-variant-numeric: tabular-nums; text-align: right; overflow-wrap: anywhere; }
.server-track { position: relative; height: 6px; background: var(--raised); border-radius: 2px; overflow: hidden; }
.server-mark { position: absolute; inset-block: 0; border-radius: 2px; background: var(--k-action); }
.server-phase:is([data-phase=database],[data-phase=external],[data-phase=service]) .server-mark { background: var(--k-cache); }
.server-phase:is([data-phase=guard],[data-phase=validation]) .server-mark { background: var(--k-guard); }
@container server-timing (max-width: 285px) {
  .server-phase { grid-template-columns: minmax(0, 1fr) 9ch; gap: 5px; }
  .server-track { grid-column: 1 / -1; grid-row: 2; }
}
.milestone.start, .milestone-line.start { color: var(--k-nav); }
.milestone.commit, .milestone-line.commit { color: var(--good); }
.milestone.hydration, .milestone-line.hydration { color: var(--k-decode); }
.milestone.adoption, .milestone-line.adoption { color: var(--k-patch); }
.milestone-line { position: absolute; top: 0; bottom: 0; border-left: 1px dashed currentColor; opacity: .32; z-index: 1; pointer-events: none; }
.span-time { font: 11.5px/1.3 var(--mono); color: var(--text-2); text-align: right; align-self: center; overflow-wrap: anywhere; }
.span-bar { position: absolute; min-width: 0; padding: 0; }
.span-bar.opt-bar { border: 0; }
.gap-total { color: var(--k-gap); }
.gap-track { height: 10px; position: relative; }
.gap-segment { position: absolute; top: 0; bottom: 0; background: repeating-linear-gradient(125deg, var(--k-gap) 0 1px, transparent 1px 3px); }
.span-bar-sim {
  position: absolute; right: 0; top: 0; bottom: 0;
  background: repeating-linear-gradient(
    -45deg,
    rgba(14,15,18,.48),
    rgba(14,15,18,.48) 3px,
    transparent 3px,
    transparent 6px
  );
  border-left: 1px dashed rgba(14,15,18,.7);
  pointer-events: auto;
}

.main-col { container: timeline / inline-size; --gutter: 18px; }
.trace-bar, .filter-bar { gap: 14px; padding-inline: var(--gutter); background: var(--bg); }
.trace-bar { padding-block: 13px 7px; border-bottom: 0; }
.trace-bar .ui-seg { flex-shrink: 0; background: var(--bg); }
.trace-bar .ui-seg button { padding: 7px 13px; font-size: 12px; }
.trace-bar .ui-seg button[aria-checked="false"] { color: var(--text-2); }
.trace-bar .search-box { min-width: 100px; height: 34px; padding-inline: 12px; gap: 9px; }
.search-box input { width: 0; min-width: 0; }
.search-box input:focus-visible { outline: none; }
.search-box:focus-within { border-color: var(--accent); }
.filter-bar { flex-wrap: nowrap; padding-block: 0 8px; gap: 10px; }
.dots { flex: 1; min-width: 0; gap: 3px; overflow-x: auto; flex-wrap: nowrap; }
.dot-btn, .fold-all { font: 500 12px/1 var(--sans); height: 30px; cursor: pointer; border-radius: 5px;
  display: inline-flex; align-items: center; flex-shrink: 0; gap: 6px; padding-inline: 6px;
  color: var(--text-2); border: 0; background: transparent; }
.dot-btn:hover, .fold-all:hover { color: var(--text); background: var(--raised); }
.dot-btn .swatch { width: 7px; height: 7px; border: 1px solid var(--k-dot); }
.dot-btn.on .swatch { background: var(--k-dot); }
.dot-btn:not(.on) { opacity: .7; text-decoration: line-through; }
.dot-cnt, .branch-count { font: 11px/1.2 var(--mono); color: #8993A6; }
.nav-group { --columns: minmax(0, clamp(240px, 34%, 410px)) minmax(0, 1fr) 74px; }
button:is(.grp-head, .branch-row, .span-row, .ev-row) {
  width: 100%; text-align: left; color: inherit; border: 0; border-radius: 0;
  border-bottom: 1px solid rgba(38,42,51,.65); cursor: pointer;
}
button:is(.branch-row, .span-row, .ev-row) { background-color: transparent; }
button.grp-head { gap: 10px; height: 45px; padding: 0 var(--gutter); border-color: var(--line); }
.grp-head svg, .branch-label svg { color: var(--text-2); flex-shrink: 0; }
.grp-head[aria-expanded=true] svg, .branch-row[aria-expanded=true] svg { transform: rotate(90deg); }
.grp-head .grp-pill { background: transparent; padding: 0; gap: 7px; font-family: var(--sans); font-size: 12px; }
.grp-pill::before { content: ""; width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
.grp-href { font-size: 13px; }
.grp-ms { color: var(--text); font-size: 12px; margin-left: 8px; }
.grp-by { background: transparent; color: var(--text-2); }
.span-row, .branch-row, .ruler-row {
  display: grid; grid-template-columns: var(--columns); gap: 12px; padding: 0 var(--gutter);
  align-items: stretch; min-height: 39px;
}
.ruler-row { align-items: center; min-height: 34px; color: #8993A6; letter-spacing: .035em; }
.ruler-time, .gap-total { text-align: right; }
.gap-summary summary { cursor: pointer; list-style: none; font-size: 11px; color: var(--text-2); letter-spacing: normal; }
.gap-summary summary::-webkit-details-marker { display: none; }
.gap-label { font: 500 12px/1.35 var(--sans); }
.gap-label::before { content: ""; display: inline-block; width: 6px; height: 6px; margin: 0 13px 1px 3px;
  border: solid currentColor; border-width: 1.5px 1.5px 0 0; transform: rotate(45deg); }
.gap-summary[open] .gap-label::before { transform: rotate(135deg); }
.gap-list { padding-block: 9px; background: var(--surface); font-size: 11px; }
.gap-list span { white-space: nowrap; }
.branch-label { display: flex; align-items: center; min-width: 0; gap: 10px; }
.branch-name { font: 600 13px/1.35 var(--sans); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.branch-error, .span-row[data-tone=bad] .span-meta { color: var(--bad); }
.branch-track { position: relative; display: flex; align-items: center; height: 100%; }
.branch-mark { position: absolute; height: 5px; opacity: .83; border-radius: 2px; }
.branch-mark[data-instant=true] { width: 5px !important; transform: translateX(-50%); border-radius: 50%; }
.branch-row[aria-expanded=true] .branch-mark { opacity: .42; }
.branch-row .span-time { color: var(--text-2); }
.span-label { gap: 9px; }
.span-label.nested { padding-left: 29px; position: relative; }
.span-label.nested::before, .branch-children .span-label::after {
  content: ""; position: absolute; left: 7px; width: 13px; top: 0; height: 50%; border-left: 1px solid var(--line-strong);
}
.span-label.nested::before { border-bottom: 1px solid var(--line-strong); border-bottom-left-radius: 4px; }
.branch-children .span-label::after { top: 50%; }
.branch-children .span-row:last-of-type .span-label::after { display: none; }
.span-name { min-width: 0; }
.span-dot { width: 6px; height: 6px; flex-shrink: 0; border-radius: 50%; }
.span-meta { max-width: 48%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 12px/1.3 var(--sans); color: var(--text-2); }
.span-track { height: auto; min-height: 18px; }
.span-track .grid-line { top: 0; bottom: 0; }
.span-bar { height: 9px; border-radius: 3px; }
.span-diamond { width: 7px; height: 7px; }
.span-row[data-tone="muted"] .span-meta { color: var(--warn); }
button:is(.span-row, .ev-row).here { background-color: var(--wash-warn); }
.gap-summary summary:hover, .branch-row:hover, button.span-row:hover, button.ev-row:hover { background: var(--surface); }
button.ev-row.selected { background: var(--raised); }
button.span-row.selected { background: color-mix(in srgb, var(--row-color, var(--accent)) 10%, var(--bg)); }
button.span-row.selected .span-name, button.span-row.selected .span-time { color: var(--row-color, var(--accent)); }
button:is(.grp-head, .branch-row, .span-row, .ev-row, .dot-btn):focus-visible, .gap-summary summary:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
@container timeline (max-width: 1000px) {
  .fold-all span { display: none; }
  .dots { gap: 1px; }
  .dot-btn { font-size: 11px; padding-inline: 5px; gap: 4px; }
  .nav-group, .trace-bar, .filter-bar { --gutter: 12px; }
}
@container timeline (max-width: 780px) {
  .dot-cnt { display: none; }
  .trace-bar { gap: 7px; padding-block: 8px 5px; }
  .trace-bar .ui-seg button { padding-inline: 7px; font-size: 11px; }
  .filter-bar { padding-bottom: 5px; }
  .nav-group { --columns: minmax(0, 40%) minmax(0, 1fr) 58px; }
  .span-row, .ruler-row, .branch-row { gap: 8px; }
  .span-label { gap: 6px; }
  .scrub-hints { display: none; }
  .span-name { font-size: 11.5px; }
  .ruler-tick:nth-child(even):not(.end) { visibility: hidden; }
  .tail-count { margin-left: 0; }
}
@container timeline (max-width: 545px) {
  .trace-bar { justify-content: space-between; }
  .trace-bar .search-box { order: 1; flex-basis: 100%; height: 30px; }
  .trace-bar .ui-seg button { padding-inline: 6px; }
  .grp-by, .grp-pill::before { display: none; }
  button.grp-head { gap: 6px; }
  .nav-group { --columns: minmax(0, 47%) minmax(0, 1fr) 47px; }
  .nav-group, .trace-bar, .filter-bar { --gutter: 9px; }
  .branch-name { font-size: 12px; }
  .branch-label { gap: 5px; }
  .span-label.nested { padding-left: 17px; }
  .span-label.nested::before { width: 6px; }
  .span-label { display: grid; grid-template-columns: auto minmax(0, 1fr); align-content: center; gap: 2px 6px; padding-block: 6px; }
  .span-label .span-meta { grid-column: 2; max-width: 100%; font-size: 11px; }
  .span-label .ev-ssr { display: none; }
  .span-time { font-size: 10.5px; }
  .ruler-tick:not(:first-child):not(.end) { visibility: hidden; }
  .timeline-milestones { gap: 3px 9px; font-size: 10px; }
  .gap-label { font-size: 11px; }
}
`
