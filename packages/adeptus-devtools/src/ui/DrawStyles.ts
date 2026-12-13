export const drawStyles = `
.draw-detail { min-width: 0; overflow-wrap: anywhere; padding: 16px; }
.ev-detail.draw-detail { padding-left: clamp(12px, 5%, 48px); }
.draw-eyebrow {
  display: flex; align-items: center; gap: 7px; color: var(--k-patch);
  font: 600 11px/1.3 var(--mono); letter-spacing: .06em;
}
.draw-plan { color: var(--text-2); letter-spacing: normal; font-weight: 500; }
.draw-plan::before { content: "·"; color: var(--text-3); margin-right: 7px; }
.draw-heading {
  display: flex; align-items: baseline; justify-content: space-between; gap: 6px 14px;
  flex-wrap: wrap; margin-top: 8px;
}
.draw-route { min-width: 0; font: 600 18px/1.3 var(--sans); letter-spacing: -.015em; }
.draw-duration { font: 500 15px/1.3 var(--mono); margin-left: auto; white-space: nowrap; }
.draw-cause { color: var(--text-2); font: 12px/1.5 var(--sans); margin-top: 6px; }
.draw-metrics {
  display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); margin: 16px 0;
  border-block: 1px solid var(--line);
}
.draw-metric { display: flex; flex-direction: column; gap: 4px; padding: 13px 8px 13px 0; }
.draw-metric:nth-child(even) { padding-left: 14px; padding-right: 0; border-left: 1px solid var(--line); }
.draw-metric:nth-child(n+3) { border-top: 1px solid var(--line); }
.draw-value { font: 600 20px/1.2 var(--mono); font-variant-numeric: tabular-nums; }
.draw-label { color: var(--text-2); font: 12px/1.35 var(--sans); }
.draw-context { font: 600 13px/1.4 var(--sans); margin-bottom: 9px; }
.draw-detail .kv-grid { gap: 6px 12px; grid-template-columns: minmax(0, 10ch) minmax(0, 1fr); }
.draw-detail .measurement-scope { margin: 12px 0 14px; }
.draw-detail details.jv-box > summary { cursor: pointer; list-style: none; }
.draw-detail details.jv-box > summary::-webkit-details-marker { display: none; }
.draw-detail details.jv-box:not([open]) > summary { border-bottom: 0; }
.draw-detail details.jv-box > summary::before { content: "▸"; color: var(--text-2); }
.draw-detail details.jv-box[open] > summary::before { transform: rotate(90deg); }
.draw-detail .jv-title { color: var(--text-2); }
`
