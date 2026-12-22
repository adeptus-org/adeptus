import { connectionStyles } from "./ui/ConnectionStyles"
import { connectionHistoryStyles } from "./ui/ConnectionHistoryStyles"
import { connectionInspectorStyles } from "./ui/ConnectionInspectorStyles"
import { instanceStyles } from "./ui/InstanceStyles"
import { inspectionStyles } from "./ui/InspectionStyles"
import { ancestorStyles } from "./ui/AncestorStyles"
import * as Styles from "./BaseStyles"
import { drawStyles } from "./ui/DrawStyles"
import { timelineStyles } from "./ui/TimelineStyles"

/**
 * Combines the core DevTools stylesheet with styles for `@adeptus/ui` headless
 * primitives (`Tabs`, `SegmentedControl`, `Switch`, `Slider`, `Accordion`, `Tooltip`).
 */
export const devtoolsCss = `${Styles.css}

:host, [data-adeptus-devtools] {
  font-family: var(--sans);
  color: var(--text);
  font-size: 12px;
  -webkit-font-smoothing: antialiased;
  /* The panel's design tokens */
  --k-decode: #C9A3FF;
  --k-describe: #6FD6E8;
  --k-template: #7FD3A0;
  --k-patch: #FF9E64;
  --k-transition: #9CA1AF;
  --k-paint: #5A5F6B;
  --k-router: #94A9FA;
  --k-live: #E698DA;
  --k-queue: #D1A6FD;
  --k-gap: #BBC1CE;
  --cause-fail: var(--bad);
  --cause-die: #C9A3FF;
  --cause-interrupt: var(--text-2);
  --ttl-fresh: rgba(127, 211, 160, .67);
  --ttl-stale: rgba(242, 193, 78, .53);
  --ttl-expired: var(--line-strong);
  --heat-cold: #6FD6E8;
  --heat-warm: #F2C14E;
  --heat-hot: #FF7A8A;
  --xray-layout: #8AB4FF;
  --xray-page: #5EC4B6;
  --xray-stream: #6FD6E8;
  --cmp-a: #FF9E64;
  --cmp-b: #8AB4FF;
  --replay: #C9A3FF;
  --wash-accent: rgba(138, 180, 255, .12);
  --wash-good: rgba(127, 211, 160, .12);
  --wash-warn: rgba(242, 193, 78, .12);
  --wash-bad: rgba(255, 122, 138, .12);
  --delay-hover-intent: 300ms;
  --stagger: 40ms;
  --ease-time: linear;
}

/* Custom dark scrollbars coupled to design tokens */
* {
  scrollbar-width: thin;
  scrollbar-color: var(--line-strong) transparent;
}
*::-webkit-scrollbar { width: 7px; height: 7px; }
*::-webkit-scrollbar-track { background: transparent; }
*::-webkit-scrollbar-thumb {
  background: var(--line-strong);
  border-radius: 999px;
  border: 2px solid transparent;
  background-clip: padding-box;
}
*::-webkit-scrollbar-thumb:hover { background: var(--text-3); }
*::-webkit-scrollbar-corner { background: transparent; }
.nav-minimap::-webkit-scrollbar { height: 5px; }

/* Docked drawer: bottom by default on all viewports, resizable via top handle */
.sheet:not(.popout) {
  left: 0 !important;
  right: 0 !important;
  top: auto !important;
  bottom: 0 !important;
  width: 100% !important;
  height: var(--dock-h, min(64vh, 620px)) !important;
  min-height: 180px;
  max-height: 88vh;
  border-top: 1px solid var(--line-strong) !important;
  border-left: 0 !important;
  border-radius: 12px 12px 0 0 !important;
  box-shadow: 0 -12px 36px rgba(0,0,0,.55);
}
.dock-resize-handle {
  position: relative;
  height: 7px;
  flex-shrink: 0;
  cursor: ns-resize;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--surface);
  touch-action: none;
  user-select: none;
}
.dock-resize-handle::before {
  content: "";
  width: 40px;
  height: 3px;
  border-radius: 999px;
  background: var(--line-strong);
  transition: background-color 120ms ease, width 120ms ease;
}
.dock-resize-handle:hover::before,
.dock-resize-handle[data-dragging]::before {
  background: var(--accent);
  width: 56px;
}

/* Cards inside Cache / Lab / Routes / Agent tabs */
.cache-card {
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 8px;
  margin-bottom: 8px;
  overflow: hidden;
}
.cache-card.impacted {
  border-color: rgba(242,193,78,.55);
  box-shadow: inset 2px 0 0 var(--warn);
}
.cache-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 9px 10px;
  cursor: pointer;
}
.cache-head:hover { background: var(--raised); }
.dep-grid { padding: 8px 10px 10px; border-top: 1px solid var(--line); background: var(--bg); }
.sec-title { font: 600 12px/1 var(--sans); color: var(--text); }

/* adeptus-ui headless primitive bindings inside DevTools Shadow DOM */
.ui-seg {
  position: relative;
  display: inline-flex;
  align-items: center;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 7px;
  padding: 2px;
  gap: 2px;
}
.ui-seg [data-slot="segmented-control-indicator"],
.ui-seg [data-slot="indicator"] {
  position: absolute;
  inset-block: 2px;
  border-radius: 5px;
  background: var(--raised);
  border: 1px solid var(--line-strong);
  pointer-events: none;
  transition: transform 160ms cubic-bezier(.22,1,.36,1), width 160ms cubic-bezier(.22,1,.36,1);
}
.ui-seg button {
  position: relative;
  z-index: 1;
  border: none;
  background: transparent;
  color: var(--text-3);
  padding: 4px 9px;
  border-radius: 5px;
  font: 500 11px/1 var(--sans);
  cursor: pointer;
  white-space: nowrap;
}
.ui-seg button:hover { color: var(--text); }
.ui-seg button[data-state="checked"],
.ui-seg button[aria-checked="true"],
.ui-seg button[data-checked] {
  color: var(--text);
  background: var(--raised);
  font-weight: 600;
}

/* Compact render-state SegmentedControl (Live | Loading | Error) */
.ui-seg-rs {
  margin-left: auto;
  display: inline-flex;
  border: 1px solid var(--line);
  border-radius: 6px;
  overflow: hidden;
  background: var(--bg);
}
.ui-seg-rs button {
  border: none;
  background: transparent;
  color: var(--text-3);
  padding: 3px 7px;
  font: 500 10.5px/1 var(--mono);
  cursor: pointer;
}
.ui-seg-rs button:hover { color: var(--text); }
.ui-seg-rs button.on-live { background: var(--raised); color: var(--text); font-weight: 600; }
.ui-seg-rs button.on-loading { background: rgba(242,193,78,.2); color: var(--warn); font-weight: 600; }
.ui-seg-rs button.on-error { background: rgba(255,122,138,.2); color: var(--bad); font-weight: 600; }

/* adeptus-ui Tabs (Main rail, docked tab bar, right-pane Element | Event tabs) */
.ui-tabs-root { display: flex; flex: 1; min-height: 0; overflow: hidden; }
.ui-tabs-root.docked { flex-direction: column; container: drawer / size; }
.ui-tabs-root.inspector { flex-direction: column; }
@container drawer (height > 355px) {
  .xray-card { max-height: 55cqh; overflow: auto; }
}
@container drawer (max-height: 355px) {
  .ui-tabs-root.docked .ui-tab-panel:has(.main-col) { overflow-y: auto; }
  .ui-tabs-root.docked .main-col { min-height: 100%; height: max-content; overflow: visible; }
  .ui-tabs-root.docked .ui-scroll-root { flex: none; overflow: visible; }
  .ui-tabs-root.docked .ui-scroll-viewport { overflow-y: visible; }
}
.ui-tabs-list-rail {
  width: 90px; flex-shrink: 0; overflow-y: auto; background: var(--surface); border-right: 1px solid var(--line);
  display: flex; flex-direction: column; align-items: center; padding: 12px 4px; gap: 6px; position: relative;
}
.rail-tabs { display: flex; flex-direction: column; align-items: center; gap: 4px; }
.dock-tabs { flex-shrink: 0; overflow-x: auto; }
.dock-tabs .ui-tabs-list-dock { min-width: max-content; }
.insp-tabs { display: flex; align-items: center; gap: 4px; position: relative; }
.rail-sep {
  width: 42px; height: 1px; background: var(--line); margin: 6px 0; flex-shrink: 0;
}
.popout-bar { min-height: 58px; padding-inline: 16px; gap: 12px; }
.popout-bar .rec-pill, .popout-bar .tab-picker-btn, .popout-bar .url-bar { height: 32px; white-space: nowrap; }
.popout-bar .url-bar { min-width: 160px; container-type: inline-size; }
.popout-bar .url-bar input, .tab-picker-wrap { min-width: 0; }
.popout-bar .dt-overhead { overflow: hidden; text-overflow: ellipsis; }
@container (max-width: 280px) {
  .url-bar .hint { display: none; }
}
.tab-picker-btn { max-width: 100%; }
.tab-picker-btn .tp-title { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.tab-picker-btn .meta-txt { color: var(--text-2); }
.scrub-info { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; line-height: 1.4; }
.scrub-top .icon-btn, .scrub-hints, .live-pill { flex-shrink: 0; white-space: nowrap; }
.main-col .scrubber {
  display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 2fr); align-items: center;
  gap: 4px 16px; padding: 6px 12px 10px;
}
.main-col .scrub-top { grid-column: 1 / -1; min-width: 0; margin-bottom: 0; }
.main-col .ui-scrub-slider { grid-column: 2; grid-row: 2; padding: 0 3px; }
.main-col .tick-strip { grid-column: 1; grid-row: 2; overflow-x: auto; }
.rail-btn { width: 76px; min-height: 60px; justify-content: center; gap: 7px; font-size: 11px; color: var(--text-2); }
.rail-btn.on { background: var(--wash-accent); color: var(--accent); box-shadow: none; }
.inspect-tool { position: relative; --tool-ink: var(--k-guard); }
.inspect-tool.xray { --tool-ink: var(--k-action); }
.inspect-tool[aria-pressed="true"] {
  color: var(--tool-ink); background: color-mix(in srgb, var(--tool-ink) 12%, transparent);
  border-color: transparent; box-shadow: none;
}
.inspect-tool[aria-pressed="true"] span::before, .icon-btn.inspect-tool[aria-pressed="true"]::after {
  content: ""; display: inline-block; width: 6px; height: 6px; border-radius: 50%;
  background: var(--tool-ink); vertical-align: 1px; margin-right: 4px;
}
.icon-btn.inspect-tool[aria-pressed="true"]::after { position: absolute; top: 2px; right: 2px; margin: 0; }
.icon-btn.inspect-tool { width: 32px; height: 32px; }
@media (max-width: 1440px) {
  .popout-bar { gap: 6px; padding-inline: 10px; }
  .popout-bar .meta-txt { display: none; }
}
@media (max-width: 800px) {
  .head { gap: 5px; overflow-x: auto; }
  .head .title-wrap, .head .brand-icon, .scrub-hints, .popout-bar .brand-name { display: none; }
  .popout-bar .tab-picker-wrap { max-width: 160px; }
  .popout-bar { flex-wrap: wrap; overflow: visible; }
  .popout .url-bar { order: 1; flex-basis: 100%; }
  .head .adv-pill { margin-right: auto; }
}
@media (max-width: 500px) {
  .head { padding: 6px; }
  .main-col .scrubber { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
  .scrub-top { gap: 2px; }
  .popout-bar .tab-picker-wrap { max-width: 125px; }
  .head .adv-pill { max-width: 94px; overflow: hidden; text-overflow: ellipsis; }
  .ui-tabs-list-dock .tab { padding-inline: 8px; }
}
.ui-tabs-list-dock {
  display: flex; align-items: center; gap: 2px; padding: 0 12px;
  border-bottom: 1px solid var(--line); background: var(--surface); flex-shrink: 0; position: relative;
}
.ui-tabs-list-insp {
  display: flex; align-items: center; gap: 4px; padding: 8px 12px 0;
  border-bottom: 1px solid var(--line); background: var(--surface); flex-shrink: 0; position: relative;
}
.ui-tab-panel { display: flex; flex: 1; min-width: 0; min-height: 0; overflow: hidden; }
.ui-tab-panel[hidden] { display: none; }
.ui-tab-panel.col { flex-direction: column; }

/* adeptus-ui Switch */
.ui-switch {
  position: relative;
  display: inline-flex;
  align-items: center;
  width: 32px;
  height: 18px;
  border-radius: 999px;
  border: 1px solid var(--line-strong);
  background: var(--bg);
  padding: 2px;
  cursor: pointer;
  flex-shrink: 0;
  transition: background 140ms ease, border-color 140ms ease;
}
.ui-switch:hover { border-color: var(--text-3); }
.ui-switch[data-checked],
.ui-switch[data-state="checked"],
.ui-switch[aria-checked="true"] {
  background: rgba(138,180,255,.32);
  border-color: var(--accent);
}
.ui-switch [data-slot="switch-thumb"],
.ui-switch [data-slot="thumb"] {
  display: block;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: var(--text-2);
  flex-shrink: 0;
  transition: transform 140ms cubic-bezier(.22,1,.36,1), background 140ms ease;
}
.ui-switch[data-checked] [data-slot="switch-thumb"],
.ui-switch[data-state="checked"] [data-slot="switch-thumb"],
.ui-switch[aria-checked="true"] [data-slot="switch-thumb"],
.ui-switch[data-checked] [data-slot="thumb"],
.ui-switch[data-state="checked"] [data-slot="thumb"],
.ui-switch[aria-checked="true"] [data-slot="thumb"] {
  transform: translateX(14px);
  background: var(--accent);
}

/* adeptus-ui Resizable split pane (pop-out Timeline | Right Inspector) */
.ui-split { display: flex; flex: 1; min-width: 0; min-height: 0; overflow: hidden; }
.ui-split-panel { display: flex; flex-direction: column; min-width: 0; min-height: 0; overflow: hidden; }
.ui-split-panel .detail-col { flex: 1; min-height: 0; width: 100%; border-left: 0; }
.ui-split-handle {
  width: 6px; flex-shrink: 0; cursor: col-resize; position: relative;
  background: transparent; border-left: 1px solid var(--line);
  transition: background 120ms ease, border-color 120ms ease;
  touch-action: none; user-select: none;
}
.ui-split-handle::after {
  content: ""; position: absolute; inset: 0 -3px;
}
.ui-split-handle:hover,
.ui-split-handle:active,
.ui-split-handle[data-hovering],
.ui-split-handle[data-dragging] { background: rgba(138,180,255,.22); border-left-color: var(--accent); }

/* adeptus-ui ScrollArea */
.ui-scroll-root { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: hidden; }
.ui-scroll-viewport { flex: 1; min-height: 0; overflow-x: hidden; overflow-y: auto; }
.ruler-track { overflow: hidden; }
.ruler-tick.end {
  transform: translateX(-100%);
  border-left: 0;
  border-right: 1px solid var(--line-strong);
  padding-left: 0;
  padding-right: 4px;
}

/* adeptus-ui Accordion trigger */
.ui-acc-trigger {
  width: 100%; border: 0; background: transparent; text-align: left;
  font: inherit; color: inherit;
}

/* adeptus-ui Slider (Time-Travel scrubber) */
.ui-scrub-slider { padding: 2px 0 6px; }
.ui-scrub-control { position: relative; display: flex; align-items: center; height: 14px; cursor: pointer; }
.ui-scrub-track { position: relative; flex: 1; height: 4px; border-radius: 999px; background: var(--line); }
.ui-scrub-ind { position: absolute; height: 100%; border-radius: 999px; background: var(--accent); }
.ui-scrub-thumb {
  width: 12px; height: 12px; border-radius: 50%;
  background: var(--text); border: 2px solid var(--accent);
  cursor: grab;
}
.ui-scrub-thumb[data-dragging] { cursor: grabbing; }
.sr-only {
  position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px;
  overflow: hidden; clip: rect(0,0,0,0); white-space: nowrap; border: 0;
}

/* ── Interaction states & motion ─────────────────────────────────────────── */
:host, [data-adeptus-devtools] {
  --dur-instant: 60ms;
  --dur-fast: 120ms;
  --dur-base: 180ms;
  --dur-slow: 260ms;
  --dur-enter: 320ms;
  --ease-out: cubic-bezier(.2, .8, .2, 1);
  --ease-in: cubic-bezier(.4, 0, 1, 1);
  --ease-in-out: cubic-bezier(.4, 0, .2, 1);
  --ease-spring: cubic-bezier(.34, 1.56, .64, 1);
}

.live-pill .dot {
  width: 6px; height: 6px; border-radius: 50%; background: currentColor; display: inline-block;
}

@media (prefers-reduced-motion: no-preference) {
  .btn-ghost, .btn-warn, .btn-primary, .btn-danger, .icon-btn, .rail-btn,
  .dot-btn, .tab, .insp-tab, .ui-seg button, .ui-seg-rs button, .rs-seg button,
  .popover button, .tab-menu-item {
    transition:
      background-color var(--dur-fast) var(--ease-out),
      border-color var(--dur-fast) var(--ease-out),
      color var(--dur-fast) var(--ease-out),
      box-shadow var(--dur-base) var(--ease-out),
      opacity var(--dur-fast) var(--ease-out),
      transform var(--dur-fast) var(--ease-spring);
  }
  .btn-ghost:active, .btn-warn:active, .btn-primary:active, .btn-danger:active,
  .dot-btn:active, .ui-seg button:active, .ui-seg-rs button:active, .rs-seg button:active {
    transform: scale(.97);
    transition-duration: var(--dur-instant);
    transition-timing-function: var(--ease-out);
  }
  .icon-btn:active, .rail-btn:active { transform: scale(.92); transition-duration: var(--dur-instant); }
  .btn-warn:hover, .btn-primary:hover { filter: brightness(1.08); }

  /* Tabs sliding indicator (powered by adeptus-ui Tabs.Indicator) */
  .ui-tabs-list-dock, .ui-tabs-list-insp { position: relative; }
  .tab.on, .insp-tab.on { border-bottom-color: transparent; }
  .tab-ink {
    position: absolute; left: 0; bottom: 0; height: 2px; border-radius: 1px; background: var(--text);
    pointer-events: none;
    transition: transform var(--dur-base) var(--ease-in-out), width var(--dur-base) var(--ease-in-out);
  }
  .ui-tabs-list-insp .tab-ink { background: var(--accent); }

  /* Render state segmented sliding thumb */
  .rs-seg {
    margin-left: auto; display: inline-flex; border: 1px solid var(--line);
    border-radius: 6px; overflow: hidden; background: var(--bg);
    position: relative; isolation: isolate; padding: 2px;
  }
  .rs-seg button {
    border: none; background: transparent; color: var(--text-3); padding: 3px 7px;
    font: 500 10.5px/1 var(--mono); cursor: pointer; position: relative; z-index: 1;
  }
  .rs-seg button:hover { color: var(--text); }
  .rs-seg button.on-live { color: var(--text); font-weight: 600; }
  .rs-seg button.on-loading { color: var(--warn); font-weight: 600; }
  .rs-seg button.on-error { color: var(--bad); font-weight: 600; }
  .rs-seg .thumb {
    position: absolute; z-index: 0; top: 2px; bottom: 2px; left: 0; border-radius: 4px;
    width: var(--segmented-control-indicator-width, 0);
    transform: translateX(var(--segmented-control-indicator-left, 0));
    background: var(--raised);
    transition:
      transform var(--dur-base) var(--ease-spring),
      width var(--dur-base) var(--ease-spring),
      background-color var(--dur-fast) var(--ease-out);
  }
  .rs-seg[data-state="loading"] .thumb { background: rgba(242,193,78,.2); }
  .rs-seg[data-state="error"] .thumb { background: rgba(255,122,138,.2); }
  .rs-seg:has(.thumb[data-visible]) button[aria-checked="true"] { background: transparent; }

  /* Switch spring physics */
  .ui-switch { transition: background-color var(--dur-base) var(--ease-out), border-color var(--dur-fast) var(--ease-out); }
  .ui-switch [data-slot="switch-thumb"],
  .ui-switch [data-slot="thumb"] { transition: transform var(--dur-base) var(--ease-spring), width var(--dur-instant) var(--ease-out), background-color var(--dur-fast) var(--ease-out); }
  .ui-switch:active [data-slot="switch-thumb"],
  .ui-switch:active [data-slot="thumb"] { width: 15px; }

  /* Timeline rows */
  .ev-row, .span-row {
    transition:
      background-color var(--dur-fast) var(--ease-out),
      box-shadow var(--dur-base) var(--ease-out),
      opacity var(--dur-slow) var(--ease-out);
  }
  .span-bar, .ev-bar { transition: background-color var(--dur-fast) var(--ease-out), filter var(--dur-fast) var(--ease-out); }
  .span-row:hover .span-bar, .ev-row:hover .ev-bar { filter: brightness(1.12); }

  .span-row.arrived, .ev-row.arrived { animation: row-in var(--dur-base) var(--ease-out), row-wash 900ms linear; }
  .span-row.arrived .span-bar, .ev-row.arrived .ev-bar {
    transform-origin: left center; animation: bar-grow var(--dur-slow) var(--ease-out);
  }
  @keyframes row-in { from { opacity: 0; transform: translateY(-4px); } }
  @keyframes row-wash { from { background-color: rgba(138,180,255,.12); } to { background-color: transparent; } }
  @keyframes bar-grow { from { transform: scaleX(0); } }

  /* Filter chips & Data fields */
  .dot-btn .swatch { transition: background-color var(--dur-fast) var(--ease-out), box-shadow var(--dur-fast) var(--ease-out); }
  .prop-in { transition: background-color var(--dur-fast) var(--ease-out), border-color var(--dur-fast) var(--ease-out); }
  .data-row { transition: background-color var(--dur-slow) var(--ease-out); }
  .data-undo { transition: opacity var(--dur-fast) var(--ease-out), transform var(--dur-fast) var(--ease-spring); }
  .data-undo:active { transform: rotate(-30deg) scale(.92); }

  /* Entering surfaces */
  .sheet.open { animation: sheet-in var(--dur-enter) var(--ease-out); }
  @keyframes sheet-in { from { opacity: 0; transform: translateY(16px); } }

  .popover, .tab-menu { transform-origin: top left; animation: pop-in var(--dur-slow) var(--ease-out); }
  @keyframes pop-in { from { opacity: 0; transform: translateY(-4px) scale(.96); } }

  .tt-banner { animation: banner-in var(--dur-slow) var(--ease-out); }
  @keyframes banner-in { from { opacity: 0; transform: translateY(-100%); } }
  .frozen-banner { animation: frozen-in var(--dur-slow) var(--ease-out); }
  @keyframes frozen-in { from { opacity: 0; transform: translate(-50%, -10px); } }

  /* Ambient pulses */
  .live-pill:not(.past) .dot { animation: live-ring 1.6s var(--ease-out) infinite; }
  @keyframes live-ring {
    from { box-shadow: 0 0 0 0 rgba(127,211,160,.6); }
    to { box-shadow: 0 0 0 6px rgba(127,211,160,0); }
  }
  .held-card { animation: held-breathe 1.2s var(--ease-in-out) infinite alternate; }
  @keyframes held-breathe {
    from { border-color: rgba(242,193,78,.4); }
    to { border-color: rgba(242,193,78,.8); }
  }
  .flash { animation: flash-out 750ms var(--ease-out) forwards; transition: none; }
  @keyframes flash-out { 0%, 20% { opacity: 1; } 100% { opacity: 0; } }
}

.popout-bar .brand-icon {
  width: 24px; height: 24px; border-radius: 7px; background: var(--accent); color: #0E0F12;
  display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0;
}
.popout-bar .brand-name {
  font: 600 13px/1 var(--sans); color: var(--text); margin-right: 4px; flex-shrink: 0;
}
.tab-picker-btn .tp-title { font-weight: 600; color: var(--text); }
.tab-picker-btn .tp-chev { display: inline-flex; color: var(--text-3); margin-left: 2px; }
.dot-idle { width: 7px; height: 7px; border-radius: 50%; background: var(--text-3); flex-shrink: 0; }
.tab-menu-item .tm-status {
  margin-left: auto; display: inline-flex; align-items: center; gap: 5px;
  font: 500 11px/1 var(--mono); color: var(--text-3); flex-shrink: 0;
}
.tab-menu-item.active .tm-status { color: var(--text-2); }
.tab-menu-item .tm-check { display: inline-flex; color: var(--accent); }
.tab-menu-toggle .tm-toggle-icon { display: inline-flex; color: var(--text-3); }
.url-bar .url-icon { display: inline-flex; color: var(--text-3); flex-shrink: 0; }
.rec-pill { display: inline-flex; align-items: center; gap: 6px; }
.dt-overhead { font: 500 10.5px/1 var(--mono); color: var(--text-3); white-space: nowrap; font-variant-numeric: tabular-nums; }
.rec-pill .rec-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--bad); flex-shrink: 0; }
.rec-pill.paused .rec-dot { background: var(--text-3); }
.launcher-label { color: var(--text-2); font-weight: 500; }

/* Pop-out full-width footer & Navigation Minimap cards (08-popout-timeline.png) */
.scrubber.popout-footer {
  border-top: 1px solid var(--line); background: var(--surface);
  padding: 8px 12px 10px; flex-shrink: 0;
}
.nav-minimap {
  display: flex; align-items: stretch; gap: 6px; overflow-x: auto; padding-top: 2px;
}
.mini-nav {
  text-align: left; color: var(--text);
  flex: 1 1 0; min-width: 96px; max-width: 240px;
  display: flex; flex-direction: column; gap: 6px;
  padding: 6px 8px; border-radius: 7px;
  background: var(--bg); border: 1px solid var(--line);
  cursor: pointer; user-select: none;
  transition: border-color 120ms ease, background-color 120ms ease;
}
.mini-nav:hover { border-color: var(--line-strong); background: var(--raised); }
.mini-nav.active { border-color: rgba(138,180,255,.55); background: rgba(138,180,255,.06); }
.mini-nav.failed { border-color: rgba(255,122,138,.45); }
.mini-nav.failed .mini-href { color: var(--bad); }
.mini-href {
  font: 500 10.5px/1.2 var(--mono); color: var(--text-2);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.mini-nav.active .mini-href { color: var(--text); }
.mini-bars {
  display: flex; align-items: flex-end; gap: 2px; height: 14px;
}
.mini-bar {
  width: 3px; border-radius: 1.5px; opacity: .88; flex-shrink: 0; cursor: pointer;
  transition: transform 100ms ease, opacity 100ms ease;
}
.mini-bar:hover { transform: scaleY(1.25); opacity: 1; }
.mini-bar.here { outline: 1.5px solid var(--text); outline-offset: 1px; opacity: 1; }

/* Connection-lost progress bar (09-popout-states.png) */
.lost-progress {
  height: 3px; border-radius: 999px; background: var(--raised); overflow: hidden; margin-bottom: 10px;
}
.lost-progress-bar {
  width: 35%; height: 100%; border-radius: 999px; background: var(--warn);
  animation: lost-slide 1.8s ease-in-out infinite;
}
@keyframes lost-slide {
  0% { transform: translateX(-100%); }
  100% { transform: translateX(320%); }
}

/* Frozen app-tab indicator when time-traveling with DevTools popped out or closed */
.frozen-frame {
  position: fixed; inset: 0; pointer-events: none; z-index: 2147483645;
  border: 2px solid rgba(242,193,78,.72);
  box-shadow: inset 0 0 28px rgba(242,193,78,.14);
}
.frozen-banner {
  position: fixed; top: 12px; left: 50%; transform: translateX(-50%); z-index: 2147483646;
  display: inline-flex; align-items: center; gap: 10px;
  padding: 8px 10px 8px 12px; border-radius: 10px;
  background: rgba(21,23,28,.96); border: 1px solid rgba(242,193,78,.55);
  box-shadow: 0 10px 28px rgba(0,0,0,.55);
  color: var(--text); font: 12px/1.2 var(--sans);
}
.frozen-icon {
  width: 24px; height: 24px; border-radius: 6px;
  background: rgba(242,193,78,.16); color: var(--warn);
  display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0;
}
.frozen-copy { display: flex; flex-direction: column; gap: 2px; }
.frozen-title { font: 600 12px/1.2 var(--mono); color: var(--warn); }
.frozen-sub { font-size: 11px; color: var(--text-2); }

/* Effect Cause explorer (CauseView.ts) */
.cause-box {
  margin: 8px 0 10px;
  border-radius: 8px;
  border: 1px solid rgba(255,122,138,.35);
  background: rgba(255,122,138,.05);
  overflow: hidden;
}
.cause-head {
  padding: 5px 10px;
  font: 700 10px/1 var(--mono);
  letter-spacing: .06em;
  color: var(--bad);
  background: rgba(255,122,138,.08);
  border-bottom: 1px solid rgba(255,122,138,.22);
}
.cause-item { padding: 8px 10px; border-bottom: 1px solid var(--line); }
.cause-item:last-child { border-bottom: 0; }
.cause-row { display: flex; align-items: center; gap: 6px; margin-bottom: 4px; flex-wrap: wrap; }
.cause-badge {
  font: 700 10px/1 var(--mono);
  padding: 3px 6px;
  border-radius: 4px;
}
.cause-badge.fail { background: rgba(255,122,138,.18); color: var(--bad); }
.cause-badge.die { background: rgba(201,163,255,.2); color: var(--k-action); }
.cause-badge.interrupt { background: rgba(242,193,78,.18); color: var(--warn); }
.cause-tag {
  font: 600 11px/1 var(--mono);
  color: var(--text);
  padding: 2px 6px;
  border-radius: 4px;
  background: var(--raised);
  border: 1px solid var(--line);
}
.cause-msg { font: 12px/1.4 var(--mono); color: var(--text); overflow-wrap: anywhere; }
.cause-stack { margin-top: 6px; font: 10.5px/1.4 var(--mono); color: var(--text-3); }
.cause-stack summary { cursor: pointer; user-select: none; color: var(--text-2); }
.cause-stack pre {
  margin: 5px 0 0; padding: 6px 8px; border-radius: 6px;
  background: var(--bg); border: 1px solid var(--line);
  overflow-x: auto; white-space: pre; color: var(--text-3);
}

/* Live Cache TTL countdown bar */
.ttl-track { height: 2px; background: var(--bg); overflow: hidden; }
.ttl-fill { height: 100%; transition: width 900ms linear, background-color 200ms ease; }
.ttl-fill.fresh { background: var(--good); }
.ttl-fill.stale { background: var(--warn); opacity: .55; }

/* Screen 13: Commit pipeline stacked breakdown bar */
.tail-box {
  padding: 12px var(--gutter);
  background: var(--surface);
  border-bottom: 1px solid var(--line);
}
.tail-head {
  display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
  font: 700 10px/1.4 var(--mono); letter-spacing: .05em; color: var(--text-2);
  margin-bottom: 6px;
}
.tail-count { margin-left: auto; font-weight: 500; letter-spacing: normal; color: var(--text-2); }
.tail-bar {
  display: flex; height: 5px; border-radius: 5px; overflow: hidden;
  background: var(--bg); margin-bottom: 6px;
}
.tail-seg { height: 100%; min-width: 0; }
.tail-legend { display: flex; flex-wrap: wrap; gap: 10px; font: 11px/1.2 var(--mono); color: var(--text-2); }
.tail-leg-item { display: inline-flex; align-items: center; gap: 5px; }
.tail-swatch { width: 7px; height: 7px; border-radius: 2px; flex-shrink: 0; }
.tail-leg-ms { color: var(--text); font-weight: 600; }

/* Screen 14: Upgraded Cause Viewer */
.cause-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.cause-counts { margin-left: auto; display: inline-flex; gap: 5px; flex-wrap: wrap; }
.cause-pill { font: 600 10px/1 var(--mono); padding: 2px 6px; border-radius: 5px; border: 1px solid transparent; }
.cause-pill.fail { background: var(--wash-bad); border-color: rgba(255,122,138,.35); color: var(--cause-fail); }
.cause-pill.die { background: rgba(201,163,255,.14); border-color: rgba(201,163,255,.35); color: var(--cause-die); }
.cause-pill.interrupt { background: var(--raised); border-color: var(--line-strong); color: var(--cause-interrupt); }
.cause-hint { margin-top: 3px; font-size: 10.5px; color: var(--text-3); }
.cause-frames { margin-top: 6px; }
.cause-frames-title { font: 700 9.5px/1 var(--mono); letter-spacing: .06em; color: var(--text-3); margin-bottom: 4px; }
.cause-frame-line { font: 10.5px/1.4 var(--mono); color: var(--accent); overflow-wrap: anywhere; }
.cause-actions {
  display: flex; align-items: center; gap: 6px; flex-wrap: wrap;
  padding: 8px 10px; border-top: 1px solid var(--line); background: var(--surface);
}

/* Screen 16: Dual-segment Cache lifetime bar + What-If card */
.life {
  position: relative; display: flex; height: 4px; margin: 0 10px 8px;
  border-radius: 999px; overflow: visible; background: var(--bg);
}
.life-fresh { width: 65%; height: 100%; background: var(--ttl-fresh); border-radius: 999px 0 0 999px; }
.life-stale { width: 35%; height: 100%; background: var(--ttl-stale); border-radius: 0 999px 999px 0; }
.life-now {
  position: absolute; top: -3px; bottom: -3px; width: 2px; border-radius: 1px;
  background: var(--text); transform: translateX(-1px);
  transition: left 950ms var(--ease-time);
}
.cache-card.selected { border-color: rgba(138,180,255,.5); }
.whatif-card {
  margin-top: 12px; padding: 10px 12px; border-radius: 10px;
  background: var(--surface); border: 1px solid var(--line-strong);
}
.whatif-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
.whatif-title { font: 600 12px/1.2 var(--sans); color: var(--text); }
.whatif-rows { display: flex; flex-direction: column; gap: 5px; margin-bottom: 8px; }
.whatif-row { display: flex; align-items: center; justify-content: space-between; font-size: 11.5px; color: var(--text-2); }
.whatif-note {
  padding: 6px 8px; border-radius: 6px; background: var(--bg); border: 1px solid var(--line);
  font-size: 11px; color: var(--text-2);
}

/* Screen 18: Advisor pill & drawer */
.adv-pill {
  display: inline-flex; align-items: center; gap: 5px; padding: 4px 9px; border-radius: 999px;
  border: 1px solid var(--line); background: var(--surface); font: 600 11px/1 var(--sans);
  cursor: pointer; white-space: nowrap; flex-shrink: 0;
}
.adv-pill.good { color: var(--good); border-color: rgba(127,211,160,.3); background: var(--wash-good); }
.adv-pill.warn { color: var(--warn); border-color: rgba(242,193,78,.35); background: var(--wash-warn); }
.adv-pill.bad { color: var(--bad); border-color: rgba(255,122,138,.4); background: var(--wash-bad); }
.adv-pill.open { box-shadow: 0 0 0 1px currentColor; }
.advisor-drawer {
  padding: 10px 12px; background: var(--surface); border-bottom: 1px solid var(--line-strong);
  display: flex; flex-direction: column; gap: 8px; flex-shrink: 0; max-height: 240px; overflow-y: auto;
}
.advisor-head { display: flex; align-items: center; gap: 8px; }
.advisor-card {
  padding: 9px 11px; border-radius: 8px; background: var(--bg); border: 1px solid var(--line);
  display: flex; flex-direction: column; gap: 6px;
}
.advisor-card.problem { border-color: rgba(255,122,138,.35); }
.advisor-card-top { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.advisor-title { font: 600 12px/1.2 var(--sans); color: var(--text); }
.advisor-gain {
  margin-left: auto; font: 600 10.5px/1 var(--mono); padding: 3px 7px; border-radius: 5px;
  background: var(--wash-good); color: var(--good);
}
.advisor-detail { font-size: 11.5px; color: var(--text-2); line-height: 1.4; }
.advisor-foot { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }

/* Screen 19: Compare A vs B */
.mini-nav.cmp-a { border-color: var(--cmp-a); box-shadow: 0 0 0 1px var(--cmp-a); }
.mini-nav.cmp-b { border-color: var(--cmp-b); box-shadow: 0 0 0 1px var(--cmp-b); }
.cmp-badge {
  display: inline-flex; align-items: center; justify-content: center;
  width: 15px; height: 15px; border-radius: 4px; font: 700 10px/1 var(--mono);
  margin-right: 5px; color: #0E0F12; flex-shrink: 0;
}
.cmp-badge.a { background: var(--cmp-a); }
.cmp-badge.b { background: var(--cmp-b); }
.cmp-wrap {
  padding: 10px 12px; background: var(--surface); border-bottom: 1px solid var(--line-strong);
  display: flex; flex-direction: column; gap: 10px; flex-shrink: 0; max-height: 300px; overflow-y: auto;
}
.cmp-head { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.cmp-href { font: 600 11.5px/1 var(--mono); color: var(--text); }
.cmp-vs { font-size: 11px; color: var(--text-3); padding: 0 4px; }
.cmp-cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(110px, 1fr)); gap: 6px; }
.cmp-card { padding: 7px 9px; border-radius: 8px; background: var(--bg); border: 1px solid var(--line); }
.cmp-card-title { font-size: 10px; color: var(--text-3); margin-bottom: 3px; }
.cmp-card-vals { display: flex; align-items: center; gap: 4px; font: 600 11px/1.2 var(--mono); }
.cmp-val-a { color: var(--cmp-a); }
.cmp-val-b { color: var(--cmp-b); }
.cmp-arrow { color: var(--text-3); }
.cmp-delta { margin-top: 3px; font: 700 12px/1 var(--mono); }
.cmp-delta.good { color: var(--good); }
.cmp-delta.bad { color: var(--bad); }
.cmp-delta.muted { color: var(--text-3); }
.cmp-table { display: flex; flex-direction: column; border: 1px solid var(--line); border-radius: 8px; overflow: hidden; background: var(--bg); }
.cmp-row {
  display: grid; grid-template-columns: minmax(110px, 26%) 1fr 1fr 72px; gap: 8px; align-items: center;
  padding: 5px 10px; border-bottom: 1px solid var(--line); font: 11px/1.2 var(--mono);
}
.cmp-row.head { background: var(--surface); font-size: 9.5px; color: var(--text-3); letter-spacing: .05em; }
.cmp-row:last-child { border-bottom: 0; }
.cmp-span-name { color: var(--text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cmp-bar-cell { display: grid; grid-template-columns: minmax(0, 1fr) 58px; align-items: center; gap: 6px; }
.cmp-bar { height: 7px; border-radius: 3px; min-width: 0; }
.cmp-bar.a { background: var(--cmp-a); }
.cmp-bar.b { background: var(--cmp-b); }
.cmp-ms { font-size: 10px; color: var(--text-2); white-space: nowrap; }
.cmp-none { color: var(--text-3); }
.cmp-change { text-align: right; font-weight: 600; }
.cmp-change.good { color: var(--good); }
.cmp-change.bad { color: var(--bad); }
.cmp-change.muted { color: var(--text-3); }

/* Screen 22: Cmd+K Command Palette */
.kbd-btn { width: auto; padding: 0 7px; font: 600 10.5px/1 var(--mono); border: 1px solid var(--line); }
.kbd-chip { font: 500 10px/1 var(--mono); padding: 3px 6px; border-radius: 4px; background: var(--raised); border: 1px solid var(--line); color: var(--text-3); }
.palette-backdrop {
  position: fixed; inset: 0; z-index: 2147483647;
  background: rgba(8, 9, 12, .56);
  width: 100%; height: 100%; border: 0; padding: 0; margin: 0;
}
.palette-panel {
  position: fixed; inset: 10vh 0 auto; z-index: 2147483647; padding: 0; margin: 0 auto;
  width: min(520px, 92vw); max-height: 70vh;
  display: flex; flex-direction: column; overflow: hidden;
  border-radius: 12px; background: var(--surface); border: 1px solid var(--line-strong);
  box-shadow: 0 16px 40px rgba(0,0,0,.55);
  animation: pop-in var(--dur-slow) var(--ease-out);
}
.palette-host { display: contents; }
.palette-commands { display: flex; flex-direction: column; min-height: 0; }
.palette-host [hidden], .palette-empty:not([data-empty]) { display: none; }
.palette-input-row {
  display: flex; align-items: center; gap: 8px; padding: 10px 12px;
  border-bottom: 1px solid var(--line); color: var(--text-3);
}
.palette-input {
  flex: 1; border: 0; outline: 0; background: transparent;
  color: var(--text); font: 13px/1.3 var(--sans);
}
.palette-list { flex: 1; overflow-y: auto; padding: 6px; }
.palette-sec { font: 700 9.5px/1 var(--mono); letter-spacing: .08em; color: var(--text-3); padding: 8px 8px 4px; }
.palette-item {
  width: 100%; display: flex; align-items: center; gap: 8px; padding: 7px 8px;
  border: 0; border-radius: 6px; background: transparent; color: var(--text);
  font: 12px/1.2 var(--sans); text-align: left; cursor: pointer;
}
.palette-item[data-highlighted] { background: var(--raised); }
.palette-ico { display: inline-flex; color: var(--accent); flex-shrink: 0; }
.palette-title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.palette-meta { font: 10.5px/1 var(--mono); color: var(--text-3); flex-shrink: 0; }
.palette-foot {
  display: flex; align-items: center; gap: 12px; padding: 7px 12px;
  border-top: 1px solid var(--line); background: var(--bg);
  font: 10.5px/1 var(--mono); color: var(--text-3);
}

/* Screen 23: Slow 3G / Network profile */
.net-banner {
  display: flex; align-items: center; gap: 8px; padding: 8px 10px; margin-bottom: 10px;
  border-radius: 8px; background: var(--wash-warn); border: 1px solid rgba(242,193,78,.4);
  color: var(--warn); font: 600 12px/1.2 var(--sans);
}
.net-banner-txt { flex: 1; min-width: 0; }
.net-badge { border: 0; cursor: pointer; }
.net-card {
  padding: 10px; border-radius: 10px; background: var(--surface); border: 1px solid var(--line);
  margin-bottom: 14px;
}
.net-card-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; }
.net-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; }
.net-opt {
  display: flex; flex-direction: column; align-items: center; gap: 3px; padding: 9px 6px;
  border-radius: 8px; border: 1px solid var(--line); background: var(--bg);
  color: var(--text-2); cursor: pointer;
}
.net-opt:hover { border-color: var(--line-strong); color: var(--text); }
.net-opt.active { border-color: var(--warn); background: var(--wash-warn); color: var(--warn); }
.net-opt-name { font: 600 11.5px/1 var(--sans); }
.net-opt-sub { font: 10px/1 var(--mono); opacity: .78; }

/* Screen 20 & 21: Repro Pack & MCP Server */
.mcp-bar {
  display: flex; align-items: center; gap: 8px; padding: 8px 10px;
  border-radius: 8px; background: var(--surface); border: 1px solid var(--line);
  margin-bottom: 8px;
}
.mcp-tools {
  display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 5px;
}
.mcp-tool-row {
  display: flex; align-items: center; gap: 8px; padding: 6px 8px;
  border-radius: 6px; background: var(--surface); border: 1px solid var(--line); font-size: 11px;
}
.replay-banner {
  display: flex; align-items: center; gap: 8px; padding: 8px 10px; margin-bottom: 8px;
  border-radius: 8px; background: rgba(201,163,255,.12); border: 1px solid rgba(201,163,255,.4);
}
.replay-title { font: 600 12px/1.2 var(--mono); color: var(--replay); }
.repro-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.dropzone {
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px;
  padding: 16px 12px; border-radius: 10px; text-align: center;
  border: 1.5px dashed var(--line-strong); background: var(--bg);
  transition: border-color var(--dur-fast) var(--ease-out), background-color var(--dur-fast) var(--ease-out);
}
.dropzone.over { border-color: var(--accent); background: var(--wash-accent); }
.dropzone-title { font: 600 12px/1.2 var(--sans); color: var(--text); }

.sheet.scrubbing *, .sheet.scrubbing *::before, .sheet.scrubbing *::after { transition: none !important; }
:is(button, input, select, [tabindex]):focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }

${drawStyles}
${timelineStyles}
${instanceStyles}
${inspectionStyles}
${ancestorStyles}
${connectionStyles}
${connectionHistoryStyles}
${connectionInspectorStyles}
button.inspect-tool:focus-visible { outline-color: var(--tool-ink); outline-offset: -2px; }
`
