export const connectionStyles = `
.cx-root {
  --cx-pad: 22px; --cx-row-h: 48px; --cx-gap: 16px; --cx-tools: 62px; --cx-table: 58px;
  --cx-height: 51px; --cx-attempt: 46px; --cx-th: 36px; --cx-indent: 69px;
  display: flex; flex-direction: column; flex: 1; min-height: 0; min-width: 0;
  background: var(--bg); color: var(--text); font: 13px/1.4 var(--sans);
  container: connections / size;
}
.cx-root[data-mode=docked] {
  --cx-pad: 16px; --cx-row-h: 36px; --cx-gap: 12px; --cx-tools: 50px; --cx-table: 41px;
  --cx-height: 41px; --cx-attempt: 38px; --cx-th: 27px; --cx-indent: 55px;
}
.cx-workspace {
  flex: 1; display: grid; grid-template-columns: minmax(0, 1fr) clamp(340px, 28.2%, 440px);
  grid-template-rows: minmax(0,1fr); min-height: 0;
}
.cx-root[data-mode=docked] .cx-workspace { grid-template-columns: minmax(0, 1fr) clamp(320px, 30%, 406px); }
.cx-main { display: flex; flex-direction: column; min-width: 0; min-height: 0; container: cx-main / inline-size; }
.cx-scroll { flex: 1; min-height: 0; overflow: auto; overscroll-behavior: contain; }
.cx-main :is(button, select, input), .navigation-index select {
  border: 0; font: inherit; color: inherit; background: transparent; padding: 0;
}
.cx-main :is(button, select), .navigation-index select { cursor: pointer; }
.cx-main :is(button, select, input):focus-visible { outline-offset: -2px; border-radius: 5px; }
.cx-tools, .cx-tools label, .cx-tools button, .cx-row, .cx-heading,
.cx-note, .cx-notice, .cx-note button, .cx-title, .cx-total, .cx-channel-name,
.cx-id, .cx-state, .cx-activity > span:first-child, .cx-empty {
  display: flex; align-items: center; gap: 9px;
}
.cx-tools, .cx-notice {
  flex: none; gap: 12px; padding: 0 var(--cx-pad); border-bottom: 1px solid var(--line);
}
.cx-tools { min-height: var(--cx-tools); background: var(--bg); }
.cx-tools label, .cx-tools .cx-fold, .navigation-index select {
  color: var(--text-2); background: var(--surface); border: 1px solid var(--line-strong); height: 33px;
  border-radius: 6px; padding: 0 11px; white-space: nowrap; font: 500 12px/1 var(--sans);
}
.cx-tools .cx-fold { background: var(--bg); border-color: var(--line); }
.cx-tools .cx-live { gap: 5px; color: var(--k-live); border-color: #65435d; background: #302130; font: 12px var(--mono); }
.cx-live > span, .cx-state::before { content: ""; width: 7px; height: 7px; background: currentColor; border-radius: 50%; flex: none; }
.cx-tools .cx-choose { color: var(--text); min-width: 0; }
.cx-choose svg { color: var(--text-2); }
.cx-tools select, .navigation-index select {
  color-scheme: dark; height: 100%; max-width: 140px; text-overflow: ellipsis;
}
.cx-tools select { flex: 1; margin-inline: -5px; padding-left: 3px; }
.cx-tools .cx-choose select { width: 117px; }
.cx-tools .cx-search { flex: 1; min-width: 90px; }
.cx-search input { font: 13px var(--mono); color: var(--text); flex: 1; height: 100%; min-width: 0; }
.cx-search input::placeholder { color: var(--text-2); font: 13px var(--sans); }
.cx-tools label:focus-within { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent); }
.cx-tools :is(select, input):focus-visible { outline: none; }
.cx-notice { background: #231f30; min-height: 37px; color: var(--text); font-size: 12px; }
.cx-notice :is(strong,svg) { color: var(--k-action); }
.cx-notice button, .cx-note button, .cx-empty button { color: var(--accent); margin-left: auto; }
.cx-empty { padding: 52px 18px; flex-direction: column; text-align: center; color: var(--text-2); }
.cx-empty strong { color: var(--text); font-size: 15px; }
.cx-empty button { margin: 4px auto; }
.cx-tree { min-width: 755px; }
.cx-row, .cx-heading, .cx-window { width: 100%; border-bottom: 1px solid var(--line); text-align: left; }
.cx-main .cx-row { padding: 0 var(--cx-pad); color: var(--text-2); border-bottom: 1px solid var(--line); }
.cx-row strong { font-weight: 600; color: var(--text); }
.cx-row:is([aria-expanded=true]) > svg:first-child, .cx-row[aria-expanded=true] .cx-channel-name > svg { transform: rotate(90deg); }
.cx-main .cx-owner { background: var(--surface); height: var(--cx-height); font-size: 13px; gap: 11px; }
.cx-owner strong { font: 600 14px var(--mono); max-width: 45%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.cx-scope { color: var(--text-2); border-radius: 5px; padding: 4px 8px; background: var(--line); font: 500 11px var(--mono); }
.cx-new-mount { font-size: 12px; color: var(--k-action); }
.cx-spacer { flex: 1; }
.cx-heading { height: var(--cx-th); letter-spacing: .045em; text-transform: uppercase; color: var(--text-2); font: 500 11px var(--mono); }
.cx-grid {
  display: grid; grid-template-columns: 2fr 1fr 1.15fr 1.05fr 1.1fr 1fr .9fr;
  padding: 0 var(--cx-pad); white-space: nowrap;
}
.cx-grid > :nth-child(n + 3), .cx-activity > span:last-child, .cx-window > :nth-child(n + 3) { text-align: right; }
.cx-main .cx-row.cx-grid { height: var(--cx-table); color: var(--text); font: 13px var(--mono); }
.cx-row.cx-grid > strong { font-size: 16px; }
.cx-channel-name { gap: 12px; }
.cx-id { color: var(--k-live); font: 13px var(--mono); }
.cx-id strong { font: 600 14px var(--sans); }
.cx-id[data-transport=websocket] { color: var(--k-cache); }
.cx-state { color: var(--text-2); gap: 7px; font: 500 13px var(--sans); }
.cx-state[data-state=open], .cx-replay, .cx-activity:is([data-phase=activity],[data-phase=open]) > span:nth-child(2) { color: var(--good); }
.cx-state:is([data-state=connecting],[data-state=reconnecting]) { color: var(--accent); }
.cx-gap, .cx-activity[data-phase=gap] > span:nth-child(2) { color: var(--warn); }
.cx-main .cx-summary { gap: var(--cx-gap); background: #171a20; padding-left: calc(var(--cx-pad) + 10px); height: var(--cx-height); font-size: 12px; }
.cx-summary .cx-total, .cx-note .cx-total { border-left: 1px solid var(--line-strong); padding-left: var(--cx-gap); }
.cx-main .cx-attempt .cx-summary { height: var(--cx-attempt); padding-left: calc(var(--cx-indent) - 21px); background: #121419; }
.cx-summary > strong { font-size: 13px; }
.cx-summary :is(.cx-replay, .cx-gap), .cx-attempt .cx-total { font: 12px var(--mono); }
.cx-main .cx-activity {
  position: relative; display: grid; grid-template-columns: 21% 30% 1fr 108px;
  padding-right: var(--cx-pad); padding-left: calc(var(--cx-indent) + 43px); align-items: center;
}
.cx-main button.cx-activity { min-height: var(--cx-row-h); }
.cx-activity > span:first-child, .cx-activity[aria-pressed=true] > span:nth-child(3) { color: var(--text); }
.cx-activity.cx-heading > span { color: var(--text-2); }
.cx-activity > span:last-child { font-size: 12px; }
.cx-activity > span:first-child svg { position: absolute; left: calc(var(--cx-indent) + 17px); color: var(--text-2); }
.cx-row.cx-activity::before, .cx-row.cx-activity::after {
  content: ""; position: absolute; background: var(--line-strong); left: var(--cx-indent);
}
.cx-row.cx-activity::before { width: 1px; top: 0; bottom: 0; }
.cx-row.cx-activity::after { width: 11px; height: 1px; top: 50%; }
.cx-main .cx-row[aria-pressed=true], .cx-main .cx-row:focus-visible, .cx-main .cx-window[aria-pressed=true] {
  box-shadow: inset 0 0 0 2px var(--accent); background: #172131; border-radius: 5px;
}
.cx-main .cx-row[aria-pressed=true][data-phase=gap] { background: #292419; }
.cx-main .cx-row[aria-pressed=true][data-phase=activity], .cx-main .cx-window[aria-pressed=true] { background: #162921; }
.cx-main .cx-row[aria-pressed=true][data-phase] > span:last-child { color: var(--accent); }
.cx-main .cx-row[aria-pressed=true][data-phase] > span:first-child svg { color: inherit; }
.cx-main .cx-row[aria-pressed=true][data-phase=activity] span:first-child { color: var(--good); }
.cx-main .cx-row[aria-pressed=true][data-phase=gap] span:first-child { color: var(--warn); }
.cx-main .cx-row:not([aria-pressed=true]):hover, .cx-tools .cx-fold:hover, .cx-main .cx-window:hover { background: var(--raised); }
.cx-sequences, .cx-windows, .cx-between { padding: 16px var(--cx-pad); border-bottom: 1px solid var(--line); }
.cx-title { font: 600 15px var(--sans); height: 29px; margin-bottom: 9px; }
.cx-title small { margin-left: auto; color: var(--text-2); font: 12px var(--sans); }
.cx-ranges { display: flex; flex-wrap: wrap; gap: 8px; }
.cx-main .cx-range {
  --ink: var(--k-live); display: flex; flex-direction: column; flex-basis: 211px; gap: 7px;
  text-align: left; padding: 11px; border: 1px solid transparent; border-radius: 7px; font-size: 12px;
}
.cx-range[data-outcome=Missing] { --ink: var(--warn); }
.cx-range[data-outcome=Replayed] { --ink: var(--good); }
.cx-range strong { color: var(--ink); font-size: 13px; }
.cx-main .cx-range:is(:hover,[aria-pressed=true]) { border-color: var(--ink); background: color-mix(in srgb, var(--ink) 8%, transparent); }
.cx-blocks { display: flex; width: 100%; gap: 3px; margin: 2px 0 4px; }
.cx-blocks i { flex: 1; height: 24px; max-width: 46px; border-radius: 3px; background: var(--ink); }
.cx-range[data-outcome=Missing] i { background: #3a2f1c; border: 1px solid var(--warn); }
.cx-note { color: var(--text-2); font-size: 12px; min-height: 40px; }
.cx-note:is(.cx-filtered,.cx-nav-link) { padding: 0 var(--cx-pad); min-height: 44px; border-bottom: 1px solid var(--line); }
.cx-note strong { color: var(--text); font: 600 14px var(--mono); }
.cx-note strong:first-of-type { color: var(--accent); }
.cx-main .cx-window {
  display: grid; grid-template-columns: 1fr 1.8fr repeat(3,1fr); align-items: center;
  gap: 8px; padding: 0 14px; border-bottom: 1px solid var(--line); min-height: 35px; font-family: var(--mono);
}
.cx-windows { min-width: 720px; }
.cx-windows .cx-window { min-height: 32px; }
.cx-windows .cx-window[aria-pressed=true] { box-shadow: none; }
.cx-root[data-mode=docked] .cx-tree:has(.cx-row[data-phase][aria-pressed=true]) {
  --cx-height: 37px; --cx-row-h: 34px; --cx-attempt: 36px; --cx-th: 25px;
}
.cx-between { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 12px; color: var(--text-2); }
.cx-between :is(.cx-title, .cx-note) { grid-column: 1/-1; color: var(--text); }
.cx-between strong { display: block; margin-top: 6px; color: var(--text); font: 600 20px var(--mono); }
.navigation-index select { width: 100%; flex: 1; min-width: 0; max-width: none; height: 33px; color: var(--text); }
.cx-root .scrubber { display: grid; grid-template-columns: 1fr 2fr; align-items: center; padding: 6px 12px 10px; gap: 4px 16px; }
.cx-root .scrub-top { grid-column: 1/-1; margin-bottom: 0; }
.cx-root .tick-strip { grid-column: 1; grid-row: 2; overflow-x: auto; }
.cx-root .ui-scrub-slider { grid-column: 2; grid-row: 2; }
.cx-root[data-mode=docked] .cx-activity { font-size: 12px; }
.cx-root[data-mode=docked] .cx-heading { font-size: 11px; }
@container cx-main (max-width: 700px) {
  .cx-tools { flex-wrap: wrap; gap: 5px; padding: 6px 10px; }
  .cx-tools .cx-search { flex-basis: 100%; order: 3; }
  .cx-tools .cx-fold { font-size: 0; gap: 0; }
  .cx-tools .cx-choose { flex: 1; }
  .cx-tools .cx-choose select { width: 40px; }
  .cx-notice { flex-wrap: wrap; gap: 4px; padding: 8px 12px; }
}
@container connections (max-width: 1000px) {
  .cx-root .cx-workspace, .cx-root[data-mode=docked] .cx-workspace {
    grid-template-columns: minmax(0,1fr); grid-template-rows: minmax(0,1fr) minmax(100px,36%);
  }
  .cx-workspace .connection-inspector { border: 0; border-top: 1px solid var(--line); padding: 12px 16px; }
}
@container connections (max-height: 390px) {
  .cx-root .scrubber { display: none; }
  .cx-root .cx-workspace { overflow-y: auto; grid-template-rows: minmax(210px, 1fr); }
}
@container connections (max-height: 390px) and (max-width: 1000px) {
  .cx-root .cx-workspace, .cx-root[data-mode=docked] .cx-workspace { grid-template-rows: minmax(230px, 1fr) 180px; }
}
`
