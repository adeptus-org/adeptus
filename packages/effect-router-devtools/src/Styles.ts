import { Styles } from "effect-router/devtools"

/**
 * Combines the core DevTools stylesheet with styles for `effect-router-ui` headless
 * primitives (`Tabs`, `SegmentedControl`, `Switch`, `Slider`, `Accordion`, `Tooltip`).
 */
export const devtoolsCss = `${Styles.css}

:host {
  font-family: var(--sans);
  color: var(--text);
  font-size: 12px;
  -webkit-font-smoothing: antialiased;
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

/* effect-router-ui headless primitive bindings inside DevTools Shadow DOM */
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

/* effect-router-ui Tabs (Main rail, docked tab bar, right-pane Element | Event tabs) */
.ui-tabs-root { display: flex; flex: 1; min-height: 0; overflow: hidden; }
.ui-tabs-root.docked { flex-direction: column; }
.ui-tabs-list-rail {
  width: 64px; flex-shrink: 0; background: var(--surface); border-right: 1px solid var(--line);
  display: flex; flex-direction: column; align-items: center; padding: 10px 0; gap: 4px; position: relative;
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

/* effect-router-ui Switch */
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

/* effect-router-ui Resizable split pane (pop-out Timeline | Right Inspector) */
.ui-split { display: flex; flex: 1; min-width: 0; min-height: 0; overflow: hidden; }
.ui-split-panel { display: flex; flex-direction: column; min-width: 0; min-height: 0; overflow: hidden; }
.ui-split-panel .detail-col { width: 100%; border-left: 0; }
.ui-split-handle {
  width: 5px; flex-shrink: 0; cursor: col-resize; position: relative;
  background: var(--line); transition: background 120ms ease;
}
.ui-split-handle:hover,
.ui-split-handle[data-dragging] { background: var(--accent); }

/* effect-router-ui ScrollArea */
.ui-scroll-root { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: hidden; }
.ui-scroll-viewport { flex: 1; min-height: 0; overflow: auto; }

/* effect-router-ui Accordion trigger */
.ui-acc-trigger {
  width: 100%; border: 0; background: transparent; text-align: left;
  font: inherit; color: inherit;
}

/* effect-router-ui Slider (Time-Travel scrubber) */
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

/* ── Interaction states & motion (design/motion.css) ───────────────────────── */
:host {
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

  /* Rail active accent rule */
  .rail-btn { position: relative; }
  .rail-btn::before {
    content: ""; position: absolute; left: 0; top: 25%; bottom: 25%; width: 2px;
    border-radius: 1px; background: var(--accent);
    transform: scaleY(0); opacity: 0;
    transition: transform var(--dur-base) var(--ease-spring), opacity var(--dur-fast) var(--ease-out);
  }
  .rail-btn.on { box-shadow: none; }
  .rail-btn.on::before { transform: scaleY(1); opacity: 1; }

  /* Tabs sliding indicator (powered by effect-router-ui Tabs.Indicator) */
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
    width: var(--thumb-w, 0); transform: translateX(var(--thumb-x, 0));
    background: var(--raised);
    transition:
      transform var(--dur-base) var(--ease-spring),
      width var(--dur-base) var(--ease-spring),
      background-color var(--dur-fast) var(--ease-out);
  }
  .rs-seg[data-state="loading"] .thumb { background: rgba(242,193,78,.2); }
  .rs-seg[data-state="error"] .thumb { background: rgba(255,122,138,.2); }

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

.sheet.scrubbing *, .sheet.scrubbing *::before, .sheet.scrubbing *::after { transition: none !important; }
:is(button, input, select, [tabindex]):focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
`
