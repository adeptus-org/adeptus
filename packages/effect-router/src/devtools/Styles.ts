/** The panel's own styles: inside its shadow root, so the page's never reach it. */
export const css = `
:host { all: initial; }
* { box-sizing: border-box; }
.root { font: 12px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace; color: #e6e6e6; }
.launcher { position: fixed; right: 12px; bottom: 12px; z-index: 2147483646; display: flex; gap: 6px; align-items: center;
  padding: 8px 12px; border-radius: 999px; border: 1px solid #3a3f4b; background: #16181d; color: #e6e6e6;
  font: inherit; box-shadow: 0 4px 16px rgba(0,0,0,.35); cursor: pointer; }
.launcher .dot { width: 8px; height: 8px; border-radius: 50%; background: #7aa2f7; }
.launcher .bad { color: #f7768e; }
.launcher .held { color: #e0af68; font-weight: 600; }
.sheet { position: fixed; left: 0; right: 0; bottom: 0; height: min(68vh, 580px); z-index: 2147483647; display: none;
  flex-direction: column; background: #16181d; border-top: 1px solid #3a3f4b; box-shadow: 0 -8px 24px rgba(0,0,0,.4); }
.sheet.open { display: flex; }
@media (min-width: 900px) { .sheet { left: auto; width: 540px; height: 100vh; border-left: 1px solid #3a3f4b; border-top: 0; } }
header { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; padding: 8px; border-bottom: 1px solid #2a2e37; }
header strong { margin-right: auto; font-size: 13px; }
.tabs { display: flex; gap: 4px; padding: 6px 8px; border-bottom: 1px solid #2a2e37; background: #13151a; }
.tab { font: inherit; color: #8b90a0; background: transparent; border: 1px solid transparent; border-radius: 6px; padding: 4px 10px; cursor: pointer; }
.tab.on { color: #e6e6e6; background: #1f2229; border-color: #3a3f4b; }
.toolbar { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; padding: 6px 8px; border-bottom: 1px solid #22252d; }
.scrubber { display: flex; gap: 8px; align-items: center; padding: 6px 8px; border-bottom: 1px solid #2a2e37; background: #14161b; }
.scrubber input[type=range] { flex: 1; accent-color: #e0af68; }
.scrubber .label { color: #8b90a0; white-space: nowrap; }
.diff-box { padding: 8px; border-bottom: 1px solid #2a2e37; background: #111318; max-height: 160px; overflow: auto; }
.diff-row { display: flex; gap: 8px; padding: 2px 0; font-size: 11px; }
.diff-path { color: #7dcfff; min-width: 120px; }
.diff-before { color: #f7768e; text-decoration: line-through; }
.diff-after { color: #9ece6a; }
button.chip { font: inherit; color: #c0c4ce; background: #1f2229; border: 1px solid #333844; border-radius: 999px; padding: 3px 9px; cursor: pointer; }
button.chip.on { color: #16181d; background: #7aa2f7; border-color: #7aa2f7; }
button.chip.warn { color: #16181d; background: #e0af68; border-color: #e0af68; }
button.chip.danger { color: #16181d; background: #f7768e; border-color: #f7768e; }
.body { overflow: auto; flex: 1; display: flex; flex-direction: column; }
ol { list-style: none; margin: 0; padding: 0; overflow: auto; flex: 1; }
li { padding: 6px 8px; border-bottom: 1px solid #22252d; cursor: pointer; }
li .line { display: flex; gap: 8px; align-items: baseline; }
li .seq { color: #6b7080; min-width: 3ch; text-align: right; }
li .at { color: #6b7080; min-width: 6ch; text-align: right; }
li .tag { min-width: 6ch; font-weight: 600; }
li .origin { font-size: 10px; padding: 0 4px; border-radius: 4px; background: #2a2e37; color: #7dcfff; }
li .title { flex: 1; overflow-wrap: anywhere; }
li .detail { color: #8b90a0; padding-left: calc(15ch + 16px); overflow-wrap: anywhere; }
li .bar-wrap { padding-left: calc(15ch + 16px); margin-top: 3px; }
li .bar { height: 4px; border-radius: 2px; background: #7aa2f7; min-width: 4px; max-width: 100%; }
li.load .bar { background: #e0af68; }
li.bad .bar { background: #f7768e; }
li > button.chip { margin-top: 6px; }
li pre { margin: 6px 0 0; padding: 8px; background: #0f1115; border-radius: 6px; white-space: pre-wrap; overflow-wrap: anywhere; color: #c0c4ce; }
li.navigation .tag { color: #7aa2f7; } li.load .tag { color: #e0af68; } li.action .tag { color: #bb9af7; }
li.cache .tag { color: #7dcfff; } li.guard .tag { color: #2ac3de; } li.optimistic .tag { color: #ff9e64; }
li.hydration .tag { color: #73daca; } li.scope .tag { color: #9aa5ce; } li.dom .tag { color: #9ece6a; }
li.good .title { color: #9ece6a; } li.bad .title { color: #f7768e; } li.muted .title { color: #6b7080; }
li.boundary { border-top: 2px solid #3a3f4b; }
.past { color: #e0af68; font-weight: 600; }
.status { display: flex; gap: 6px; align-items: center; }
.status:empty { display: none; }
li.here { background: #2a2416; box-shadow: inset 3px 0 0 #e0af68; }
li > button.chip + button.chip { margin-left: 6px; }
.section { padding: 10px; border-bottom: 1px solid #22252d; }
.section h3 { margin: 0 0 8px; font-size: 12px; color: #a9b1d6; text-transform: uppercase; letter-spacing: .04em; }
.card { padding: 8px; margin-bottom: 8px; border: 1px solid #2a2e37; border-radius: 6px; background: #1a1d24; }
.card.impacted { border-color: #e0af68; background: #2a2416; }
.card-head { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.card-key { font-weight: 600; color: #e6e6e6; flex: 1; overflow-wrap: anywhere; }
.badge { font-size: 10px; padding: 1px 6px; border-radius: 999px; background: #262a34; color: #a9b1d6; }
.badge.good { background: rgba(158,206,106,.18); color: #9ece6a; }
.badge.bad { background: rgba(247,118,142,.18); color: #f7768e; }
.badge.warn { background: rgba(224,175,104,.18); color: #e0af68; }
.meta { margin-top: 4px; color: #8b90a0; font-size: 11px; overflow-wrap: anywhere; }
.form-row { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin-bottom: 8px; }
.form-row input, .form-row select { font: inherit; background: #0f1115; color: #e6e6e6; border: 1px solid #333844; border-radius: 4px; padding: 4px 6px; }
.empty { padding: 16px; color: #6b7080; }
.flash { position: fixed; pointer-events: none; z-index: 2147483645; border: 2px solid #9ece6a; background: rgba(158,206,106,.12);
  border-radius: 3px; transition: opacity .6s ease-out; }
`
