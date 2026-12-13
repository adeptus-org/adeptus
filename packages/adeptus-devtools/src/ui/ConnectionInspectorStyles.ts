export const connectionInspectorStyles = `
.connection-inspector {
  --ci-space: 17px;
  --ci-row-gap: 7px;
  display: flex; flex-direction: column; gap: var(--ci-space); height: 100%; min-height: 0;
  min-width: 0; overflow: auto; overscroll-behavior: contain; padding: 24px 26px;
  background: var(--surface); color: var(--text); border-left: 1px solid var(--line);
  font: 13px/1.45 var(--sans); overflow-wrap: anywhere;
}
.connection-inspector[data-mode="docked"] {
  --ci-space: 10px; --ci-row-gap: 4px; padding: 15px 19px;
}
.connection-inspector > * { flex-shrink: 0; }
.connection-inspector [data-tone="good"], .ci-state:is([data-state="open"], [data-state="Ready"]) { color: var(--good); }
.connection-inspector [data-tone="warn"] { color: var(--warn); }
.connection-inspector [data-tone="accent"] { color: var(--accent); }
.connection-inspector [data-tone="sse"], .ci-channel[data-transport="sse"] { color: var(--k-live); }
.connection-inspector [data-tone="websocket"], .ci-channel[data-transport="websocket"] { color: var(--k-cache); }
.connection-inspector [data-empty="true"] { color: var(--text-2); }
.ci-head, .ci-sibling, .ci-commit, .ci-footer, .ci-private, .ci-legend {
  display: flex; align-items: center; gap: 9px; flex-wrap: wrap; color: var(--text-2);
}
.ci-head { width: 100%; min-height: 26px; }
.ci-head strong { color: var(--text); font: 600 17px/1.35 var(--sans); }
.ci-at { margin-left: auto; font: 12px/1.4 var(--mono); color: var(--text-2); }
.ci-channel, .ci-state, .ci-legend span { display: inline-flex; align-items: center; gap: 8px; }
.ci-channel { font: 600 13px/1.4 var(--mono); }
.ci-channel strong { color: var(--text); font: 600 14px/1.35 var(--sans); }
.ci-state { margin-left: auto; font: 500 13px/1.4 var(--sans); }
.ci-state::before, .ci-legend span::before {
  content: ""; display: inline-block; width: 6px; height: 6px; border-radius: 50%; background: currentColor;
}
.ci-commit .ci-state { margin-left: 0; border-right: 1px solid var(--line-strong); padding-right: 10px; }
.ci-href { font: 600 19px/1.4 var(--mono); }
.ci-metrics { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); padding: 8px 0; gap: 8px; }
.ci-metrics div { font-size: 12px; color: var(--text-2); }
.ci-metrics strong { display: block; margin-top: 4px; color: var(--text); font: 600 22px/1.3 var(--mono); }
.ci-track { background: var(--good); border-radius: 3px; height: 9px; overflow: hidden; }
.ci-track span { display: block; height: 100%; background: var(--k-live); }
.ci-legend { font-size: 12px; justify-content: space-between; margin-top: 10px; }
.ci-legend span:first-child::before { color: var(--k-live); }
.ci-section {
  display: flex; flex-direction: column; gap: var(--ci-row-gap);
  border-top: 1px solid var(--line); padding-top: var(--ci-space);
}
.ci-section h4 {
  display: flex; align-items: center; min-height: 22px; margin: 0;
  font: 600 11px/1.4 var(--mono); letter-spacing: .05em; color: var(--text-2); text-transform: uppercase;
}
.ci-section h4 .ci-head { text-transform: none; letter-spacing: normal; }
.ci-fields {
  width: 100%; display: grid; grid-template-columns: minmax(0, 1fr) fit-content(57%);
  gap: var(--ci-row-gap) 12px; margin: 0; color: var(--text-2); align-items: baseline;
}
.ci-fields dt { line-height: 22px; }
.ci-fields dd { margin: 0; color: var(--text); text-align: right; font: 500 13px/1.45 var(--mono); }
.ci-value { display: grid; gap: 8px; }
.ci-value > strong { font: 600 26px/1.3 var(--mono); }
.ci-range { font: 500 16px/1.4 var(--mono); }
.ci-note { margin: 0; color: var(--text-2); }
.ci-footer, .ci-private { margin-top: auto; }
.ci-footer, .ci-sibling { justify-content: space-between; }
.ci-private { font-size: 12px; }
.ci-footer + .ci-private { margin-top: 0; }
.ci-action {
  display: inline-flex; align-items: center; align-self: flex-start; gap: 6px; min-height: 30px;
  padding: 0; border: 0; background: none; color: var(--accent); cursor: pointer; font: 500 12px/1.4 var(--sans);
}
.ci-action:hover { text-decoration: underline; }
.connection-inspector[data-mode="docked"] .ci-head > strong { font-size: 15px; }
.connection-inspector[data-mode="docked"] .ci-value { gap: 5px; }
.connection-inspector[data-mode="docked"] .ci-value > strong { font-size: 21px; }
.connection-inspector[data-mode="docked"] .ci-range { font-size: 14px; }
.connection-inspector[data-mode="docked"] .ci-note { font-size: 12px; }
`
