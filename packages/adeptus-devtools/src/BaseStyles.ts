/**
 * DevTools styles, on the panel's design tokens.
 * Isolated inside a ShadowRoot (docked) or dedicated pop-out document.
 */
export const css = `
:host, [data-adeptus-devtools] {
  all: initial;
  --bg: #0E0F12;
  --surface: #15171C;
  --raised: #1C1F26;
  --line: #262A33;
  --line-strong: #343947;
  --text: #E8E9ED;
  --text-2: #9CA1AF;
  --text-3: #666B78;
  --accent: #8AB4FF;
  --good: #7FD3A0;
  --warn: #F2C14E;
  --bad: #FF7A8A;
  --k-nav: #8AB4FF;
  --k-load: #F2C14E;
  --k-action: #C9A3FF;
  --k-cache: #6FD6E8;
  --k-guard: #5EC4B6;
  --k-opt: #FF9E64;
  --k-ssr: #7FD3A0;
  --k-dom: #9CA1AF;
  --sans: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  --mono: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
}
* { box-sizing: border-box; }
.root { font: 12px/1.45 var(--sans); color: var(--text); -webkit-font-smoothing: antialiased; }
.mono { font-family: var(--mono); }

/* 4-state floating launcher pill (07-launcher.png + 09-popout-states.png) */
.launcher {
  position: fixed; right: 14px; bottom: 14px; z-index: 2147483646;
  touch-action: none; user-select: none;
  display: inline-flex; gap: 8px; align-items: center;
  padding: 6px 12px 6px 6px; border-radius: 999px;
  border: 1px solid var(--line-strong); background: var(--surface); color: var(--text);
  font: 500 12px/1 var(--sans); box-shadow: 0 8px 24px rgba(0,0,0,.45); cursor: pointer;
}
.launcher[data-corner^="top"] { top: 14px; bottom: auto; }
.launcher[data-corner$="left"] { left: 14px; right: auto; }
.launcher:hover { border-color: var(--accent); }
.launcher:active { cursor: grabbing; }
.launcher .brand-badge {
  width: 24px; height: 24px; border-radius: 7px; background: var(--accent); color: #0E0F12;
  display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0;
}
.launcher .count { font-family: var(--mono); color: var(--text-2); }
.launcher .pill-bad { display: inline-flex; align-items: center; gap: 4px; padding: 3px 8px; border-radius: 999px; background: rgba(255,122,138,.14); color: var(--bad); font-family: var(--mono); font-size: 11px; }
.launcher .pill-warn { display: inline-flex; align-items: center; gap: 4px; padding: 3px 8px; border-radius: 999px; background: rgba(242,193,78,.14); color: var(--warn); font-family: var(--mono); font-size: 11px; }
.launcher .dock-btn { display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 22px; border-radius: 6px; border: 1px solid var(--line-strong); background: var(--raised); color: var(--text-2); }

/* Docked drawer & mobile bottom sheet (01-06) */
.sheet {
  position: fixed; left: 0; right: 0; bottom: 0; height: min(74vh, 620px); z-index: 2147483647;
  display: none; flex-direction: column;
  background: var(--bg); border-top: 1px solid var(--line-strong);
  border-radius: 14px 14px 0 0; box-shadow: 0 -12px 36px rgba(0,0,0,.55); overflow: hidden;
}
.sheet.open { display: flex; }
.sheet .drag-handle { width: 36px; height: 4px; border-radius: 999px; background: var(--line-strong); margin: 8px auto 2px; flex-shrink: 0; }
@media (min-width: 900px) {
  .sheet { left: auto; top: 0; width: 520px; height: 100vh; border-radius: 0; border-top: 0; border-left: 1px solid var(--line-strong); }
  .sheet .drag-handle { display: none; }
}

/* Pop-out full window mode (08-popout-timeline.png) */
.sheet.popout {
  position: fixed; inset: 0; width: 100vw; height: 100vh; border: 0; border-radius: 0; box-shadow: none; display: flex;
}
.sheet.popout .drag-handle { display: none; }

/* Header */
.head {
  display: flex; align-items: center; gap: 10px; padding: 10px 12px;
  background: var(--surface); border-bottom: 1px solid var(--line); flex-shrink: 0;
}
.head .brand-icon {
  width: 26px; height: 26px; border-radius: 7px; background: var(--accent); color: #0E0F12;
  display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0;
}
.head .title-wrap { min-width: 0; flex: 1; }
.head .title { font-weight: 600; font-size: 13px; color: var(--text); display: block; line-height: 1.2; }
.head .subtitle { font: 11px/1.3 var(--mono); color: var(--text-3); display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.head-actions { display: flex; align-items: center; gap: 2px; position: relative; }
.icon-btn {
  width: 28px; height: 28px; border-radius: 6px; border: 1px solid transparent; background: transparent;
  color: var(--text-2); display: inline-flex; align-items: center; justify-content: center; cursor: pointer;
}
.icon-btn:hover { background: var(--raised); color: var(--text); }
.icon-btn.on { background: rgba(138,180,255,.14); color: var(--accent); border-color: rgba(138,180,255,.3); }

/* Pop-out top chrome: tab picker + URL bar + recording pill */
.popout-bar {
  display: flex; align-items: center; gap: 8px; padding: 8px 12px;
  background: var(--surface); border-bottom: 1px solid var(--line); flex-shrink: 0;
}
.tab-picker-wrap { position: relative; }
.tab-picker-btn {
  display: inline-flex; align-items: center; gap: 6px; padding: 5px 10px; border-radius: 7px;
  border: 1px solid var(--line); background: var(--raised); color: var(--text);
  font: 12px/1 var(--sans); cursor: pointer;
}
.tab-picker-btn .dot-live { width: 7px; height: 7px; border-radius: 50%; background: var(--good); }
.tab-picker-btn .dot-lost { width: 7px; height: 7px; border-radius: 50%; background: var(--warn); }
.tab-picker-btn .meta-txt { font-family: var(--mono); font-size: 11px; color: var(--text-3); }
.tab-menu {
  position: absolute; top: calc(100% + 6px); left: 0; width: 290px; z-index: 40;
  background: var(--surface); border: 1px solid var(--line-strong); border-radius: 10px;
  box-shadow: 0 12px 32px rgba(0,0,0,.6); padding: 6px;
}
.tab-menu-item {
  display: flex; align-items: center; gap: 8px; width: 100%; padding: 8px 10px; border-radius: 7px;
  border: 0; background: transparent; color: var(--text); text-align: left; cursor: pointer;
}
.tab-menu-item:hover, .tab-menu-item.active { background: var(--raised); }
.tab-menu-item .tm-info { flex: 1; min-width: 0; }
.tab-menu-item .tm-title { font-weight: 500; font-size: 12px; }
.tab-menu-item .tm-href { font: 11px/1.3 var(--mono); color: var(--text-3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tab-menu-sep { height: 1px; background: var(--line); margin: 6px 0; }
.tab-menu-toggle { display: flex; align-items: center; gap: 8px; padding: 6px 10px; color: var(--text-2); font-size: 12px; cursor: pointer; }
.tab-menu-toggle input { margin-left: auto; accent-color: var(--accent); }

.url-bar {
  flex: 1; display: flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 7px;
  border: 1px solid var(--line); background: var(--bg);
}
.url-bar input {
  flex: 1; border: 0; outline: 0; background: transparent; color: var(--text); font: 12px/1.3 var(--mono);
}
.url-bar .hint { font: 10px/1 var(--mono); color: var(--text-3); padding: 2px 6px; border: 1px solid var(--line); border-radius: 4px; }
.rec-pill {
  display: inline-flex; align-items: center; gap: 6px; padding: 5px 10px; border-radius: 7px;
  background: rgba(255,122,138,.12); border: 1px solid rgba(255,122,138,.25); color: var(--bad);
  font: 500 11px/1 var(--mono); cursor: pointer;
}
.rec-pill.paused { background: var(--raised); border-color: var(--line); color: var(--text-2); }

/* Menu dropdown (more) */
.popover {
  position: absolute; top: calc(100% + 4px); right: 0; min-width: 190px; z-index: 30;
  background: var(--surface); border: 1px solid var(--line-strong); border-radius: 8px;
  box-shadow: 0 10px 28px rgba(0,0,0,.55); padding: 4px;
}
.popover button {
  display: flex; align-items: center; gap: 8px; width: 100%; padding: 7px 10px; border: 0;
  border-radius: 5px; background: transparent; color: var(--text); font: 12px/1.2 var(--sans); text-align: left; cursor: pointer;
}
.popover button:hover { background: var(--raised); }

/* Docked Tabs */
.tabs {
  display: flex; gap: 4px; padding: 0 12px; background: var(--surface); border-bottom: 1px solid var(--line); flex-shrink: 0;
}
.tab {
  display: inline-flex; align-items: center; gap: 6px; padding: 9px 10px; border: 0;
  border-bottom: 2px solid transparent; background: transparent; color: var(--text-2);
  font: 500 12px/1 var(--sans); cursor: pointer;
}
.tab:hover { color: var(--text); }
.tab.on { color: var(--text); border-bottom-color: var(--text); }
.tab .cnt { font: 10px/1 var(--mono); padding: 2px 5px; border-radius: 4px; background: var(--raised); color: var(--text-2); }
.tab .cnt.warn { background: rgba(242,193,78,.16); color: var(--warn); }

/* Pop-out workspace: left rail + main + right inspector */
.workspace { flex: 1; min-height: 0; display: flex; overflow: hidden; }
.rail {
  width: 58px; background: var(--surface); border-right: 1px solid var(--line);
  display: flex; flex-direction: column; align-items: center; padding: 8px 4px; gap: 4px; flex-shrink: 0;
}
.rail-btn {
  position: relative; width: 48px; padding: 8px 4px; border: 0; border-radius: 8px;
  background: transparent; color: var(--text-3); display: flex; flex-direction: column;
  align-items: center; gap: 4px; font: 500 10px/1 var(--sans); cursor: pointer;
}
.rail-btn:hover { color: var(--text-2); background: var(--raised); }
.rail-btn.on { color: var(--text); background: var(--raised); box-shadow: inset 2px 0 0 var(--accent); }
.rail-btn .rail-badge {
  position: absolute; top: 4px; right: 4px; min-width: 15px; height: 15px; padding: 0 4px;
  border-radius: 999px; background: var(--warn); color: #0E0F12; font: 700 9px/15px var(--mono); text-align: center;
}
.main-col { flex: 1; min-width: 0; display: flex; flex-direction: column; overflow: hidden; }
.detail-col {
  width: 340px; border-left: 1px solid var(--line); background: var(--surface);
  display: flex; flex-direction: column; overflow: auto; flex-shrink: 0;
}

/* Time-travel banner (02-timeline-time-travel.png) */
.tt-banner {
  display: flex; align-items: center; gap: 10px; padding: 8px 12px;
  background: rgba(242,193,78,.10); border-bottom: 1px solid rgba(242,193,78,.28); flex-shrink: 0;
}
.tt-banner .tt-text { flex: 1; min-width: 0; }
.tt-banner .tt-title { color: var(--warn); font-weight: 600; font-size: 12px; }
.tt-banner .tt-sub { color: var(--text-2); font-size: 11px; }
.btn-warn {
  display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px; border-radius: 7px;
  border: 0; background: var(--warn); color: #0E0F12; font: 600 12px/1 var(--sans); cursor: pointer;
}
.btn-danger {
  display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px; border-radius: 7px;
  border: 0; background: var(--bad); color: #0E0F12; font: 600 12px/1 var(--sans); cursor: pointer;
}
.btn-ghost {
  display: inline-flex; align-items: center; gap: 6px; padding: 6px 10px; border-radius: 7px;
  border: 1px solid var(--line-strong); background: var(--raised); color: var(--text); font: 500 12px/1 var(--sans); cursor: pointer;
}
.btn-ghost:hover { border-color: var(--accent); }
.btn-primary {
  display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px; border-radius: 7px;
  border: 0; background: var(--text); color: #0E0F12; font: 600 12px/1 var(--sans); cursor: pointer;
}

/* Connection lost card (09-popout-states.png) */
.lost-banner {
  margin: 10px 12px; padding: 12px; border-radius: 10px;
  background: var(--surface); border: 1px solid rgba(242,193,78,.35);
}
.lost-head { display: flex; align-items: center; gap: 8px; color: var(--warn); font-weight: 600; margin-bottom: 4px; }
.lost-meta { font: 11px/1.4 var(--mono); color: var(--text-3); margin-bottom: 10px; }
.lost-actions { display: flex; gap: 8px; }

/* Filter toolbar (01-timeline-live.png) */
.filter-bar {
  display: flex; align-items: center; gap: 8px; padding: 8px 12px;
  background: var(--bg); border-bottom: 1px solid var(--line); flex-shrink: 0; flex-wrap: wrap;
}
.search-box {
  flex: 1; min-width: 160px; display: flex; align-items: center; gap: 6px;
  padding: 5px 9px; border-radius: 7px; border: 1px solid var(--line); background: var(--surface); color: var(--text-3);
}
.search-box input {
  flex: 1; border: 0; outline: 0; background: transparent; color: var(--text); font: 12px/1.3 var(--mono);
}
.dots { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.dot-btn {
  display: inline-flex; align-items: center; gap: 5px; padding: 3px 6px; border-radius: 999px;
  border: 1px solid transparent; background: transparent; color: var(--text-2);
  font: 11px/1 var(--mono); cursor: pointer; opacity: .35;
}
.dot-btn.on { opacity: 1; }
.dot-btn.pill.on { background: var(--surface); border-color: var(--line); }
.dot-btn .swatch { width: 8px; height: 8px; border-radius: 50%; display: inline-block; }

/* Timeline Gantt columns */
.tl-head {
  display: grid; grid-template-columns: 36px 1fr 120px 54px; gap: 8px; align-items: center;
  padding: 5px 12px; font: 10px/1 var(--mono); color: var(--text-3); letter-spacing: .04em;
  border-bottom: 1px solid var(--line); background: var(--bg); flex-shrink: 0;
}
.tl-scale { display: flex; justify-content: space-between; }
.tl-scroll { flex: 1; overflow: auto; }

/* Grouped navigation / action section */
.grp-head {
  display: flex; align-items: center; gap: 8px; padding: 7px 12px;
  background: var(--surface); border-bottom: 1px solid var(--line); cursor: pointer; user-select: none;
}
.grp-head:hover { background: var(--raised); }
.grp-verb { font: 700 11px/1 var(--mono); color: var(--accent); text-transform: uppercase; }
.grp-href { font: 600 12px/1.2 var(--mono); color: var(--text); flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.grp-by { font: 10px/1 var(--mono); color: var(--text-3); padding: 2px 6px; border-radius: 4px; background: var(--raised); }
.grp-pill { display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px; border-radius: 999px; font: 11px/1 var(--mono); }
.grp-pill.good { background: rgba(127,211,160,.14); color: var(--good); }
.grp-pill.bad { background: rgba(255,122,138,.14); color: var(--bad); }
.grp-pill.muted { background: var(--raised); color: var(--text-2); }
.grp-ms { font: 11px/1 var(--mono); color: var(--text-3); min-width: 44px; text-align: right; }

/* Timeline event row */
.ev-row {
  display: grid; grid-template-columns: 36px 1fr 120px 54px; gap: 8px; align-items: center;
  padding: 6px 12px; border-bottom: 1px solid rgba(38,42,51,.55); cursor: pointer;
}
.ev-row:hover { background: rgba(28,31,38,.7); }
.ev-row.selected { background: var(--raised); }
.ev-row.here { background: rgba(242,193,78,.10); box-shadow: inset 2px 0 0 var(--warn); }
.ev-row.future { opacity: .42; }
.ev-seq { font: 11px/1 var(--mono); color: var(--text-3); text-align: right; }
.ev-label { display: flex; align-items: center; gap: 8px; min-width: 0; overflow: hidden; }
.ev-stripe { width: 3px; height: 14px; border-radius: 2px; flex-shrink: 0; }
.ev-main { font: 500 12px/1.2 var(--mono); color: var(--text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ev-sub { font: 11px/1.2 var(--mono); color: var(--text-3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ev-ssr { font: 600 9px/1 var(--mono); padding: 2px 5px; border-radius: 4px; background: rgba(127,211,160,.14); color: var(--good); }
.ev-gantt { position: relative; height: 14px; display: flex; align-items: center; }
.ev-bar { position: absolute; height: 7px; border-radius: 3px; min-width: 6px; }
.ev-dot { position: absolute; width: 6px; height: 6px; border-radius: 50%; }
.ev-dur { font: 11px/1 var(--mono); color: var(--text-3); text-align: right; }

/* Inline expanded detail (docked mode) */
.ev-detail {
  padding: 10px 12px 12px 48px; background: var(--surface); border-bottom: 1px solid var(--line);
}
.kv-grid { display: grid; grid-template-columns: 64px 1fr; gap: 4px 10px; font: 11px/1.4 var(--mono); margin-bottom: 10px; }
.kv-k { color: var(--text-3); }
.kv-v { color: var(--text); overflow-wrap: anywhere; }
.ev-actions { display: flex; flex-wrap: wrap; gap: 6px; }
pre.json-box {
  margin: 8px 0 0; padding: 8px 10px; border-radius: 7px; background: var(--bg);
  border: 1px solid var(--line); color: var(--text-2); font: 11px/1.45 var(--mono);
  white-space: pre-wrap; overflow-wrap: anywhere; max-height: 220px; overflow: auto;
}

/* Interactive syntax-highlighted JSON Tree Viewer (JsonView.ts) */
.jv-box {
  margin-top: 8px; border-radius: 8px; background: var(--bg);
  border: 1px solid var(--line); overflow: hidden;
}
.jv-bar {
  display: flex; align-items: center; gap: 6px; padding: 5px 10px;
  background: rgba(21,23,28,.9); border-bottom: 1px solid var(--line);
}
.jv-title { font: 600 10px/1 var(--mono); color: var(--text-3); text-transform: uppercase; letter-spacing: .04em; margin-right: auto; }
.jv-btn {
  font: 500 10px/1 var(--mono); padding: 3px 7px; border-radius: 5px;
  border: 1px solid var(--line-strong); background: var(--raised); color: var(--text-2); cursor: pointer;
}
.jv-btn:hover { color: var(--text); border-color: var(--accent); }
.jv-btn.copied { color: var(--good); border-color: var(--good); }
.jv-body { padding: 8px 10px; font: 11.5px/1.55 var(--mono); max-height: 280px; overflow: auto; }
.jv-raw { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--text-2); font: inherit; }
.jv-branch { display: inline-block; vertical-align: top; max-width: 100%; }
.jv-summary { cursor: pointer; list-style: none; display: inline-flex; align-items: center; gap: 4px; user-select: none; }
.jv-summary::-webkit-details-marker { display: none; }
.jv-summary::before { content: "▸"; color: var(--text-3); font-size: 10px; display: inline-block; width: 10px; transition: transform .12s; }
.jv-branch[open] > .jv-summary::before { transform: rotate(90deg); }
.jv-children { padding-left: 14px; border-left: 1px solid rgba(52,57,71,.55); margin: 2px 0 2px 4px; }
.jv-row { display: flex; align-items: baseline; padding: 1px 0; }
.jv-row.complex { display: block; }
.jv-key { color: var(--accent); cursor: pointer; flex-shrink: 0; }
.jv-key:hover { text-decoration: underline; }
.jv-idx { color: var(--text-3); flex-shrink: 0; }
.jv-punct { color: var(--text-3); }
.jv-meta { color: var(--text-3); font-size: 10px; }
.jv-str { color: var(--good); overflow-wrap: anywhere; }
.jv-num { color: var(--warn); }
.jv-bool { color: var(--k-action); }
.jv-null { color: var(--text-3); font-style: italic; }
.jv-hint { color: var(--text-3); font-size: 10px; }
.jv-qwrap { display: inline-flex; flex-wrap: wrap; align-items: baseline; gap: 5px; }
.jv-qbadge { font-size: 9px; font-weight: 600; padding: 1px 5px; border-radius: 4px; background: rgba(111,214,232,.14); color: var(--k-cache); text-transform: uppercase; }
.jv-tbadge { font-size: 9px; font-weight: 600; padding: 1px 5px; border-radius: 4px; background: rgba(201,163,255,.14); color: var(--k-action); text-transform: uppercase; }
.jv-qname { color: var(--text); font-weight: 500; }

/* State diff bottom drawer (02-timeline-time-travel.png) */
.diff-drawer {
  border-top: 1px solid var(--line-strong); background: var(--surface); flex-shrink: 0; max-height: 170px; overflow: auto;
}
.diff-head {
  display: flex; align-items: center; gap: 8px; padding: 7px 12px;
  border-bottom: 1px solid var(--line); font-weight: 600; font-size: 12px;
}
.diff-head .diff-range { margin-left: auto; font: 11px/1 var(--mono); color: var(--text-3); }
.diff-line {
  display: flex; align-items: center; gap: 8px; padding: 5px 12px;
  border-bottom: 1px solid rgba(38,42,51,.5); font: 11px/1.3 var(--mono);
}
.diff-path { color: var(--accent); flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.diff-val-old { padding: 1px 6px; border-radius: 4px; background: rgba(255,122,138,.12); color: var(--bad); }
.diff-val-new { padding: 1px 6px; border-radius: 4px; background: rgba(127,211,160,.14); color: var(--good); }

/* Bottom colored-tick scrubber (01, 02, 08) */
.scrubber {
  padding: 8px 12px 10px; background: var(--surface); border-top: 1px solid var(--line); flex-shrink: 0;
}
.scrub-top { display: flex; align-items: center; gap: 6px; margin-bottom: 8px; }
.scrub-info { font: 11px/1 var(--mono); color: var(--text-2); margin-left: 4px; }
.scrub-hints { margin-left: auto; font: 10px/1 var(--mono); color: var(--text-3); }
.live-pill {
  margin-left: auto; display: inline-flex; align-items: center; gap: 5px; padding: 3px 9px;
  border-radius: 999px; border: 0; font: 600 10px/1 var(--mono); cursor: pointer;
  background: rgba(127,211,160,.14); color: var(--good);
}
.live-pill.past { background: rgba(242,193,78,.16); color: var(--warn); }
.tick-strip {
  display: flex; align-items: center; gap: 2px; height: 22px; padding: 3px 4px;
  border-radius: 6px; background: var(--bg); border: 1px solid var(--line); overflow: hidden; cursor: pointer;
}
.tick { flex: 1; min-width: 2px; max-width: 6px; height: 10px; border-radius: 1px; opacity: .75; }
.tick.boundary { height: 16px; width: 2px; opacity: 1; }
.tick.active { height: 18px; opacity: 1; box-shadow: 0 0 0 1px var(--warn); }

/* Cache tab (03-cache.png) */
.summary-bar {
  display: flex; align-items: center; gap: 14px; padding: 10px 12px;
  border-bottom: 1px solid var(--line); font: 12px/1 var(--sans); color: var(--text-2);
}
.summary-bar strong { font-family: var(--mono); color: var(--text); }
.summary-bar .good { color: var(--good); }
.summary-bar .warn { color: var(--warn); }
.cache-row { padding: 10px 12px; border-bottom: 1px solid var(--line); cursor: pointer; }
.cache-row:hover { background: rgba(28,31,38,.55); }
.cache-row.impacted { background: rgba(242,193,78,.08); box-shadow: inset 2px 0 0 var(--warn); }
.cache-top { display: flex; align-items: center; gap: 8px; }
.cache-key { font: 600 12px/1.2 var(--mono); color: var(--text); }
.cache-sub { font: 11px/1.3 var(--mono); color: var(--text-3); margin-top: 2px; }
.cache-right { margin-left: auto; text-align: right; min-width: 96px; }
.fresh-txt { font: 11px/1.2 var(--mono); color: var(--text-2); }
.fresh-txt.stale { color: var(--warn); }
.fresh-bar { height: 4px; border-radius: 2px; background: var(--raised); margin-top: 5px; overflow: hidden; }
.fresh-fill { height: 100%; border-radius: 2px; background: var(--good); }
.fresh-fill.warn { background: var(--warn); }
.dep-diagram {
  margin-top: 10px; padding: 10px; border-radius: 8px; background: var(--bg); border: 1px solid var(--line);
}
.dep-cols { display: grid; grid-template-columns: 1fr auto 1fr auto 1fr; gap: 8px; align-items: center; }
.dep-col-title { font: 10px/1 var(--mono); color: var(--text-3); margin-bottom: 6px; letter-spacing: .04em; }
.dep-node {
  padding: 5px 8px; border-radius: 6px; border: 1px solid var(--line-strong); background: var(--surface);
  font: 11px/1.2 var(--mono); color: var(--text); margin-bottom: 4px; overflow: hidden; text-overflow: ellipsis;
}
.dep-node.center { border-color: var(--accent); color: var(--accent); background: rgba(138,180,255,.08); }
.dep-node.out { border-color: rgba(242,193,78,.5); }
.dep-arrow { color: var(--text-3); font-family: var(--mono); }
.impact-note {
  margin: 10px 0; padding: 8px 10px; border-radius: 7px; background: rgba(242,193,78,.10);
  border: 1px solid rgba(242,193,78,.28); color: var(--warn); font-size: 11px;
}

/* Lab tab (04-lab.png) */
.sec { padding: 12px; border-bottom: 1px solid var(--line); }
.sec-head { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
.sec-title { font-weight: 600; font-size: 12px; color: var(--text); display: inline-flex; align-items: center; gap: 6px; }
.sec-desc { font-size: 11px; color: var(--text-3); margin-bottom: 10px; }
.held-card {
  display: flex; align-items: center; gap: 10px; padding: 9px 10px; border-radius: 8px; margin-bottom: 6px;
  background: rgba(242,193,78,.07); border: 1px solid rgba(242,193,78,.32);
}
.tag-pill { font: 600 10px/1 var(--mono); padding: 3px 7px; border-radius: 5px; background: var(--raised); color: var(--text-2); }
.tag-pill.loader { background: rgba(242,193,78,.14); color: var(--warn); }
.tag-pill.action { background: rgba(201,163,255,.14); color: var(--k-action); }
.tag-pill.good { background: rgba(127,211,160,.14); color: var(--good); }
.tag-pill.bad { background: rgba(255,122,138,.14); color: var(--bad); }
.tag-pill.warn { background: rgba(242,193,78,.14); color: var(--warn); }

.rule-builder {
  padding: 10px; border-radius: 9px; background: var(--surface); border: 1px solid var(--line); margin-bottom: 10px;
}
.rb-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-bottom: 8px; font-size: 12px; color: var(--text-2); }
.rb-row:last-child { margin-bottom: 0; }
.seg { display: inline-flex; padding: 2px; border-radius: 6px; background: var(--bg); border: 1px solid var(--line); }
.seg button { border: 0; background: transparent; color: var(--text-2); padding: 4px 8px; border-radius: 4px; font: 11px/1 var(--mono); cursor: pointer; }
.seg button.on { background: var(--raised); color: var(--text); }
.rb-input {
  padding: 5px 8px; border-radius: 6px; border: 1px solid var(--line-strong); background: var(--bg);
  color: var(--text); font: 12px/1 var(--mono);
}
.rule-row {
  display: flex; align-items: center; gap: 8px; padding: 8px 10px; border-radius: 8px;
  border: 1px solid var(--line); background: var(--surface); margin-bottom: 6px;
}
.rule-row.disabled { opacity: .5; }
.switch { position: relative; width: 32px; height: 18px; border-radius: 999px; border: 0; background: var(--line-strong); cursor: pointer; margin-left: auto; }
.switch.on { background: var(--good); }
.switch::after { content: ""; position: absolute; top: 2px; left: 2px; width: 14px; height: 14px; border-radius: 50%; background: #0E0F12; transition: transform .15s; }
.switch.on::after { transform: translateX(14px); }

.opt-card { padding: 10px; border-radius: 8px; background: var(--surface); border: 1px solid var(--line); margin-bottom: 8px; }
.opt-chain { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin: 8px 0; font: 11px/1 var(--mono); }

/* Routes & Hydration tab (05-routes.png) */
.tree-node { position: relative; padding: 6px 0 6px 18px; }
.tree-node::before { content: ""; position: absolute; left: 5px; top: 0; bottom: 0; width: 1px; background: var(--line-strong); }
.tree-dot { position: absolute; left: 1px; top: 10px; width: 9px; height: 9px; border-radius: 50%; border: 2px solid var(--text-3); background: var(--bg); }
.tree-dot.page { border-color: var(--accent); background: var(--accent); }
.hyd-card { padding: 10px 12px; border-radius: 9px; border: 1px solid rgba(127,211,160,.3); background: rgba(127,211,160,.08); margin-bottom: 10px; }
.hyd-card.bad { border-color: rgba(255,122,138,.35); background: rgba(255,122,138,.08); }
.wf-box { padding: 10px; border-radius: 8px; background: var(--surface); border: 1px solid var(--line); margin-bottom: 10px; }
.wf-row { display: grid; grid-template-columns: 52px 1fr; gap: 8px; align-items: center; margin: 6px 0; font: 11px/1 var(--mono); color: var(--text-2); }
.wf-track { position: relative; height: 10px; border-radius: 4px; background: var(--bg); overflow: hidden; }
.wf-seg { position: absolute; top: 0; bottom: 0; border-radius: 3px; }

/* Diagnosis callouts, commit boundary divider, and Element X-Ray card */
.diag-bar { display: flex; flex-wrap: wrap; gap: 6px; padding: 6px 12px; background: rgba(21,23,28,.85); border-bottom: 1px solid var(--line); }
.diag-chip {
  display: inline-flex; align-items: center; gap: 5px; padding: 3px 8px; border-radius: 6px;
  font: 500 11px/1.2 var(--mono); background: var(--raised); color: var(--text-2); border: 1px solid var(--line);
}
.diag-chip.warn { background: rgba(242,193,78,.10); border-color: rgba(242,193,78,.32); color: var(--warn); }
.diag-chip.good { background: rgba(127,211,160,.10); border-color: rgba(127,211,160,.28); color: var(--good); }
.diag-chip.info { background: rgba(138,180,255,.10); border-color: rgba(138,180,255,.28); color: var(--accent); }
.commit-wall {
  display: flex; align-items: center; gap: 8px; padding: 4px 12px;
  font: 600 10px/1 var(--mono); color: var(--good); background: rgba(127,211,160,.05);
  border-bottom: 1px dashed rgba(127,211,160,.35); letter-spacing: .04em;
}
.commit-wall .cw-line { flex: 1; height: 1px; background: rgba(127,211,160,.25); }
.xray-card {
  margin: 8px 12px; padding: 10px 12px; border-radius: 9px;
  background: var(--surface); border: 1px solid var(--accent); box-shadow: 0 4px 16px rgba(0,0,0,.35); flex-shrink: 0;
}
.xray-head { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
.xray-title { font: 600 12px/1.2 var(--mono); color: var(--accent); }

/* Trace v2: Spans/Events bar, URL ID chips, critical path, per-nav ruler, merged bars & diamonds (10-popout-trace-v2.png) */
.trace-bar {
  display: flex; align-items: center; gap: 10px; padding: 7px 12px;
  background: var(--surface); border-bottom: 1px solid var(--line); flex-shrink: 0; flex-wrap: wrap;
}
.trace-hint { font-size: 11px; color: var(--text-3); flex: 1; min-width: 140px; }
.url-chip {
  display: inline-block; padding: 1px 6px; margin: 0 2px; border-radius: 5px;
  background: var(--raised); border: 1px solid var(--line); color: var(--text-2); font: 500 11px/1.3 var(--mono);
}
.crit-bar {
  display: flex; align-items: center; gap: 6px; flex-wrap: wrap; padding: 6px 12px;
  background: var(--surface); border-bottom: 1px solid var(--line); font-size: 11px; color: var(--text-2);
}
.crit-pill { font: 600 11px/1 var(--mono); padding: 3px 7px; border-radius: 5px; }
.crit-pill.action { background: rgba(201,163,255,.16); color: var(--k-action); }
.crit-pill.load { background: rgba(242,193,78,.16); color: var(--warn); }
.crit-pct { color: var(--text-3); font-family: var(--mono); }
.ruler-row {
  display: grid; grid-template-columns: minmax(190px, 38%) 1fr; gap: 12px; align-items: center;
  padding: 5px 12px; border-bottom: 1px solid var(--line); background: var(--bg);
  font: 10px/1 var(--mono); color: var(--text-3);
}
.ruler-track { position: relative; height: 14px; }
.ruler-tick { position: absolute; top: 0; bottom: 0; border-left: 1px solid var(--line-strong); padding-left: 4px; line-height: 14px; white-space: nowrap; }
.span-row {
  display: grid; grid-template-columns: minmax(190px, 38%) 1fr; gap: 12px; align-items: center;
  padding: 7px 12px; border-bottom: 1px solid rgba(38,42,51,.55); cursor: pointer;
}
.span-row:hover { background: rgba(28,31,38,.7); }
.span-row.selected { background: var(--raised); }
.span-row.bottleneck { background: rgba(242,193,78,.06); box-shadow: inset 2px 0 0 var(--warn); }
.span-row.future { opacity: .42; }
.span-row.here { background: rgba(242,193,78,.12); box-shadow: inset 2px 0 0 var(--warn); }
.span-label { display: flex; align-items: center; gap: 6px; min-width: 0; overflow: hidden; }
.span-label.nested { padding-left: 16px; }
.span-name { font: 500 12px/1.2 var(--mono); color: var(--text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.span-chip { font: 500 10px/1 var(--mono); padding: 2px 6px; border-radius: 5px; background: var(--raised); border: 1px solid var(--line); color: var(--text-2); white-space: nowrap; flex-shrink: 0; }
.span-chip.opt { background: rgba(255,158,100,.14); border-color: rgba(255,158,100,.3); color: var(--k-opt); }
.span-chip.good { background: rgba(127,211,160,.14); border-color: rgba(127,211,160,.28); color: var(--good); }
.span-chip.warn { background: rgba(242,193,78,.14); border-color: rgba(242,193,78,.3); color: var(--warn); }
.span-chip.bad { background: rgba(255,122,138,.14); border-color: rgba(255,122,138,.3); color: var(--bad); }
.span-track { position: relative; height: 20px; display: flex; align-items: center; }
.grid-line { position: absolute; top: -7px; bottom: -7px; width: 1px; background: rgba(38,42,51,.7); pointer-events: none; }
.commit-line { position: absolute; top: -7px; bottom: -7px; width: 1.5px; background: rgba(127,211,160,.55); pointer-events: none; z-index: 1; }
.span-bar {
  position: absolute; height: 11px; border-radius: 4px; min-width: 6px; z-index: 2;
  display: flex; align-items: center; padding: 0 6px; font: 600 10px/1 var(--mono); color: #0E0F12; overflow: hidden;
}
.span-bar.opt-bar { background: rgba(255,158,100,.42); border: 1px solid rgba(255,158,100,.6); color: var(--text); }
.span-bar-out { position: absolute; font: 500 10.5px/1 var(--mono); color: var(--text-2); white-space: nowrap; z-index: 2; }
.span-diamond {
  position: absolute; width: 8px; height: 8px; transform: translateX(-4px) rotate(45deg);
  border-radius: 1.5px; z-index: 3;
}

.empty { padding: 24px 16px; color: var(--text-3); text-align: center; font-size: 12px; }
.show-earlier { display: block; margin: 8px auto; }
.flash { position: fixed; pointer-events: none; z-index: 2147483645; border: 2px solid var(--good); background: rgba(127,211,160,.12); border-radius: 4px; transition: opacity .6s ease-out; }

/* Live Component / Ref / Region inspector inside X-Ray card & Right Pane (11-popout-element-xray.png) */
.insp-tabs {
  display: flex; align-items: center; gap: 4px; padding: 8px 12px 0;
  border-bottom: 1px solid var(--line); background: var(--surface); flex-shrink: 0;
}
.insp-tab {
  display: inline-flex; align-items: center; gap: 6px; padding: 6px 10px 8px;
  font: 600 11.5px/1 var(--sans); color: var(--text-3); border: none; background: transparent;
  border-bottom: 2px solid transparent; cursor: pointer; margin-bottom: -1px;
}
.insp-tab:hover { color: var(--text); }
.insp-tab.on { color: var(--text); border-bottom-color: var(--accent); }
.insp-body { padding: 12px; display: flex; flex-direction: column; gap: 12px; }
.el-head { display: flex; align-items: center; gap: 8px; }
.el-tag-pill {
  font: 600 11px/1 var(--mono); padding: 3px 6px; border-radius: 5px;
  background: rgba(138,180,255,.14); color: var(--accent); border: 1px solid rgba(138,180,255,.28);
}
.el-sel { font: 600 12.5px/1.2 var(--mono); color: var(--text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.anc-tree { display: flex; flex-direction: column; gap: 2px; }
.anc-row {
  display: flex; align-items: center; gap: 6px; padding: 5px 8px; border-radius: 6px;
  cursor: pointer; border: 1px solid transparent; font: 11.5px/1.2 var(--mono); color: var(--text-2);
}
.anc-row:hover { background: var(--raised); color: var(--text); }
.anc-row.on {
  background: rgba(138,180,255,.12); border-color: rgba(138,180,255,.35); color: var(--text);
}
.anc-branch { color: var(--text-3); font-size: 10px; flex-shrink: 0; }
.anc-name { font-weight: 600; color: inherit; white-space: nowrap; }
.anc-kind {
  font: 500 9.5px/1 var(--mono); padding: 2px 5px; border-radius: 4px;
  background: var(--raised); border: 1px solid var(--line); color: var(--text-3); flex-shrink: 0;
}
.anc-row.on .anc-kind { background: rgba(138,180,255,.18); border-color: rgba(138,180,255,.3); color: var(--accent); }
.anc-hint {
  margin-left: auto; font: 10.5px/1 var(--mono); color: var(--text-3);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 150px;
}

.xray-sec {
  padding-top: 10px; border-top: 1px solid var(--line);
  display: flex; flex-direction: column; gap: 7px;
}
.xray-sec-head { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.xray-sec-title {
  font: 700 10px/1 var(--mono); letter-spacing: .06em; text-transform: uppercase; color: var(--text-3);
}
.xray-sec-sub { margin-left: auto; font: 10.5px/1 var(--mono); color: var(--text-3); }

.rs-row { display: flex; align-items: center; gap: 6px; font: 11.5px/1 var(--mono); }
.rs-dot { width: 6px; height: 6px; border-radius: 50%; flex-shrink: 0; }
.rs-dot.good { background: var(--good); }
.rs-dot.warn { background: var(--warn); }
.rs-dot.bad { background: var(--bad); }
.rs-name { color: var(--text); font-weight: 500; }
.rs-seg {
  margin-left: auto; display: inline-flex; border: 1px solid var(--line);
  border-radius: 6px; overflow: hidden; background: var(--bg);
}
.rs-seg button {
  border: none; background: transparent; color: var(--text-3); padding: 3px 7px;
  font: 500 10.5px/1 var(--mono); cursor: pointer;
}
.rs-seg button:hover { color: var(--text); }
.rs-seg button.on-live { background: var(--raised); color: var(--text); font-weight: 600; }
.rs-seg button.on-loading { background: rgba(242,193,78,.2); color: var(--warn); font-weight: 600; }
.rs-seg button.on-error { background: rgba(255,122,138,.2); color: var(--bad); font-weight: 600; }

.data-table { display: flex; flex-direction: column; border: 1px solid var(--line); border-radius: 7px; overflow: hidden; background: var(--bg); }
.data-row {
  display: grid; grid-template-columns: minmax(76px, 108px) 1fr auto; gap: 8px; align-items: center;
  padding: 5px 8px; border-bottom: 1px solid rgba(38,42,51,.55); font: 11px/1.3 var(--mono);
}
.data-row:last-child { border-bottom: none; }
.data-row.edited { background: rgba(242,193,78,.05); }
.data-k { display: flex; align-items: center; gap: 5px; color: var(--accent); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.data-k .ed-dot { width: 5px; height: 5px; border-radius: 50%; background: var(--warn); flex-shrink: 0; }
.data-type { display: inline-flex; align-items: center; gap: 4px; font: 10px/1 var(--mono); color: var(--text-3); white-space: nowrap; }
.data-undo {
  border: none; background: transparent; color: var(--warn); cursor: pointer;
  padding: 1px 3px; border-radius: 3px; font: 11px/1 var(--mono);
}
.data-undo:hover { background: rgba(242,193,78,.15); }

.prop-in {
  width: 100%; padding: 2px 6px; border-radius: 4px; background: transparent;
  border: 1px solid transparent; color: var(--text); font: 11px/1.3 var(--mono); outline: none;
}
.prop-in:hover { border-color: var(--line); background: var(--surface); }
.prop-in:focus { border-color: var(--accent); background: var(--surface); }
.prop-in.num { color: var(--warn); }
.prop-in.err { border-color: var(--bad); }
.prop-ro { color: var(--text-3); font: 11px/1.3 var(--mono); overflow-wrap: anywhere; }
.prop-toggle {
  display: inline-flex; align-items: center; gap: 6px; cursor: pointer; color: var(--text-2);
}
.prop-toggle input { accent-color: var(--accent); cursor: pointer; }
.xray-footer {
  display: flex; align-items: center; gap: 6px; flex-wrap: wrap;
  padding-top: 10px; border-top: 1px solid var(--line);
}
`
