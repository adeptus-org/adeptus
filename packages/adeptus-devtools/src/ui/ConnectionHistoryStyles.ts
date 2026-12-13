export const connectionHistoryStyles = `
.ch-history {
  --ch-gutter: 22px; --ch-lane: 59px; --ch-ruler: 55px; --ch-axis: 24px; --ch-bar: 16px;
  container: channel-history / inline-size;
  flex: none; min-width: 0; color: var(--text); font: 13px/1.4 var(--sans);
}
.ch-history[data-mode=docked] {
  --ch-gutter: 16px; --ch-lane: 36px; --ch-ruler: 34px; --ch-axis: 16px; --ch-bar: 12px;
}
.ch-history button {
  padding: 0; background: none; border: 0; cursor: pointer; color: var(--accent); font: inherit;
  display: inline-flex; align-items: center; gap: 7px; border-radius: 4px;
}
.ch-history button:hover { color: var(--text); }
.ch-history button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.ch-chart, .ch-commits { padding: 20px var(--ch-gutter); }
.ch-history[data-mode=docked] .ch-chart { padding-block: 8px 11px; }
.ch-heading, .ch-note, .ch-legend, .ch-legend span, .ch-nav, .ch-channel, .ch-reference {
  display: flex; align-items: center; gap: 8px;
}
.ch-heading { justify-content: space-between; gap: 6px 15px; min-height: 34px; flex-wrap: wrap; }
.ch-heading strong { font: 600 16px/1.4 var(--sans); }
.ch-history[data-mode=docked] .ch-heading { min-height: 24px; }
.ch-history[data-mode=docked] .ch-heading strong { font-size: 14px; }
.ch-legend, .ch-note { color: var(--text-2); font-size: 12px; }
.ch-legend { gap: 5px 16px; flex-wrap: wrap; }
.ch-legend span::before { content: ""; width: 14px; height: 8px; background: #566b82; border-radius: 2px; }
.ch-legend span:nth-child(2)::before { background: var(--k-live); width: 6px; height: 6px; transform: rotate(45deg); border-radius: 0; }
.ch-legend span:nth-child(3)::before { height: 0; border-top: 1px dashed currentColor; }
.ch-legend span:nth-child(4)::before { width: 1px; height: 14px; background: var(--accent); }
.ch-note { min-height: 28px; margin-top: 13px; }
.ch-history .ch-link { margin-left: auto; flex: none; white-space: nowrap; font: 500 12px/1.4 var(--sans); min-height: 22px; }

.ch-plot {
  --ch-start: clamp(156px, 20%, 213px); position: relative; margin-top: 13px;
  padding-top: var(--ch-ruler); margin-right: 16px;
}
.ch-history[data-mode=docked] .ch-plot { margin-top: 6px; }
.ch-axis, .ch-nav { position: absolute; left: 0; top: 0; }
.ch-axis, .ch-grid, .ch-commits thead th { color: var(--text-2); font: 11px/1.3 var(--mono); }
.ch-axis, .ch-commits thead th { text-transform: uppercase; letter-spacing: .045em; }
.ch-nav { color: var(--accent); top: var(--ch-axis); font-size: 12px; gap: 6px; }
.ch-lane { display: grid; grid-template-columns: var(--ch-start) 1fr; align-items: center; height: var(--ch-lane); }
.ch-lane[data-transport=sse] { --ch-color: var(--k-live); }
.ch-lane[data-transport=websocket] { --ch-color: var(--k-cache); }
.ch-channel { color: var(--ch-color); font-weight: 600; min-width: 0; padding-right: 8px; }
.ch-channel .mono { text-overflow: ellipsis; overflow: hidden; }
.ch-channel strong { color: var(--text); font-size: 14px; }
.ch-grid { position: absolute; inset: 0 0 0 var(--ch-start); pointer-events: none; }
.ch-tick, .ch-end, .ch-marker { position: absolute; top: 0; white-space: nowrap; }
.ch-end { right: 0; }
.ch-tick { bottom: 0; right: 0; container: ruler-space / inline-size; }
@container ruler-space (max-width: 129px) { .ch-tick:not(:first-child) > span { display: none; } }
.ch-tick::after { content: ""; position: absolute; left: 0; top: var(--ch-axis); bottom: 0; border-left: 1px solid var(--line); }
.ch-marker { top: var(--ch-axis); bottom: 0; z-index: 1; }
.ch-marker:not(:last-child) { container: commit-marker / inline-size; }
@container commit-marker (max-width: 35px) { .ch-marker .ch-anchor { display: none; } }
.ch-marker::after { content: ""; position: absolute; top: 17px; bottom: 0; left: 0; border-left: 1px solid var(--accent); opacity: .6; }
.ch-marker .ch-anchor {
  position: absolute; height: 18px; left: 0; padding: 0 3px; transform: translateX(-50%); pointer-events: auto;
}
.ch-history .ch-anchor:is(:hover, [aria-pressed=true]) { background: var(--wash-accent); }
.ch-track { height: 1px; background: var(--line); position: relative; }
.ch-open, .ch-window, .ch-retry { position: absolute; top: 50%; }
.ch-open {
  height: var(--ch-bar); transform: translateY(-50%); border-radius: 3px; color: var(--ch-color);
  background: color-mix(in srgb, var(--ch-color) 35%, var(--bg));
}
.ch-open::after { content: ""; position: absolute; right: 0; top: 50%; transform: translate(50%, -50%); }
.ch-open[data-closed=true]::after { width: 2px; height: calc(var(--ch-bar) + 6px); background: currentColor; }
.ch-open[data-active=true]::after { width: 7px; height: 7px; border-radius: 50%; background: var(--good); }
.ch-window { width: 6px; height: 6px; background: var(--ch-color); transform: translate(-50%, -50%) rotate(45deg); }
.ch-window[data-replayed=true] { background: var(--good); }
.ch-retry { border-top: 1px dashed #737a89; container: channel-retry / inline-size; }
.ch-retry span {
  display: none; position: absolute; left: 50%; transform: translateX(-50%); top: 7px;
  color: var(--text-2); font: 11px/1.3 var(--mono); white-space: nowrap;
}
@container channel-retry (min-width: 56px) { .ch-retry span { display: block; } }
@container channel-retry (min-width: 134px) {
  .ch-retry span { top: -20px; }
  .ch-retry span::after { content: " to retry"; }
}

.ch-commits, .ch-reference { border-top: 1px solid var(--line); }
.ch-scroll { overflow-x: auto; }
.ch-commits table { width: 100%; border-collapse: collapse; text-align: right; font: 13px/1.35 var(--mono); }
.ch-commits th, .ch-commits td { padding: 0 13px; height: 50px; white-space: nowrap; border-bottom: 1px solid var(--line); }
.ch-commits th { font-weight: normal; text-align: left; }
.ch-commits thead th { height: 34px; text-align: right; }
.ch-commits thead th:first-child { text-align: left; width: 36%; }
.ch-commits thead th:nth-child(n+4), .ch-commits td[data-state] { text-align: center; }
.ch-commits td[data-state], .ch-status { color: var(--text-2); font: 13px/1.4 var(--sans); }
.ch-commits td[data-state=open], .ch-status[data-open=true] { color: var(--good); }
.ch-commits td[data-state=open]::before, .ch-status[data-open=true]::before {
  content: ""; display: inline-block; width: 7px; height: 7px; border-radius: 50%; background: currentColor; margin-right: 7px;
}
.ch-commits td:nth-child(2), .ch-duration { color: var(--text-2); }
.ch-commits tbody tr { position: relative; }
.ch-commits tbody tr:hover { background: var(--surface); }
.ch-commits tbody tr[data-selected=true], .ch-reference[data-selected=true], .ch-commits tbody tr:focus-within {
  outline: 2px solid var(--accent); outline-offset: -2px; background: var(--wash-accent);
}
.ch-history .ch-route { gap: 12px; min-height: 30px; }
.ch-commits .ch-route::after { content: ""; position: absolute; inset: 0; }
.ch-commits .ch-route:focus-visible { outline: 0; }
.ch-href { color: var(--text); max-width: 32cqi; text-overflow: ellipsis; white-space: nowrap; overflow: hidden; }
.ch-reference { min-height: 40px; padding: 3px var(--ch-gutter); border-radius: 4px; }
.ch-reference .ch-route { font: 12px var(--mono); flex-wrap: wrap; gap: 3px 10px; }
.ch-duration { font-family: var(--sans); }
.ch-status { padding-left: 10px; border-left: 1px solid var(--line-strong); }
@container channel-history (max-width: 760px) {
  .ch-commits th, .ch-commits td { padding-inline: 6px; font-size: 12px; }
  .ch-commits .ch-href { max-width: 25cqi; }
  .ch-commits .ch-route { gap: 6px; }
}
@container channel-history (max-width: 656px) {
  .ch-heading { align-items: flex-start; flex-direction: column; }
  .ch-commits .ch-heading { flex-direction: row; align-items: center; }
  .ch-legend { gap: 6px 12px; }
  .ch-plot { --ch-start: 134px; }
  .ch-channel { font-size: 12px; gap: 5px; }
  .ch-channel strong { font-size: 12px; }
  .ch-tick:nth-child(even) { visibility: hidden; }
  .ch-note { flex-wrap: wrap; }
}
@container channel-history (max-width: 410px) {
  .ch-plot { --ch-start: 108px; }
  .ch-channel svg { display: none !important; }
  .ch-tick:not(:first-child) { display: none; }
}
`
