export const inspectionStyles = `
.run-layout{display:flex;min-height:0;flex:1}
.run-detail{width:clamp(280px,30%,520px);border-left:1px solid var(--line);background:var(--surface);overflow:auto}
@media(max-width:760px){.run-layout{flex-direction:column}.run-detail{width:auto;height:35%;border-top:1px solid var(--line)}}
.event-tools{display:grid;gap:12px;min-width:0;margin:12px 0}
.causal-head,.rule-strip{display:flex;align-items:center;flex-wrap:wrap;gap:6px}
.event-rules{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}
.event-rules select{grid-column:1/-1;width:100%;min-width:0;max-width:100%;height:28px;background:var(--bg);color:var(--text);border:1px solid var(--line);border-radius:6px;padding:0 6px;font:11px var(--mono)}
.rule-action,.rule-strip button,.causal-steps button{appearance:none;border:0;cursor:pointer}
.rule-action:focus-visible,.rule-strip button:focus-visible,.causal-steps button:focus-visible{outline:1px solid var(--accent);outline-offset:-1px}
.rule-action,.rule-strip button{font:500 11px var(--sans);color:var(--text-2);padding:5px 7px;border-radius:5px;background:transparent}
.event-rules button{background:var(--raised);color:var(--text);min-height:27px}
.rule-action:hover,.rule-strip button:hover,.causal-steps button:hover{color:var(--text);background:#ffffff0e}
.rule-strip{padding:6px 14px;max-height:84px;overflow:auto;flex:none}
.rule-strip button{background:#8ab4ff12;color:var(--accent);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.causal{min-width:0;border-top:1px solid var(--line);padding-top:8px}
.causal-head{justify-content:space-between;font-size:12px;font-weight:600}
.causal-head button{color:var(--accent)}
.causal-steps{max-height:208px;overflow:auto;display:grid;grid-template-columns:minmax(0,1fr);gap:2px;margin-top:6px}
.causal-steps button{min-width:0;text-align:left;padding:7px 10px;display:grid;grid-template-columns:minmax(0,1fr);gap:4px;background:transparent;border-left:1px solid var(--line-strong);color:var(--text);font:11px var(--mono)}
.causal-steps span{font-weight:500}
.causal-steps small{font:10px var(--mono);color:var(--text-2)}
.causal-steps span,.causal-steps small{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.causal-steps button[aria-pressed=true],.span-row.linked:not(.selected),.ev-row.linked:not(.selected){background:#8ab4ff0e;box-shadow:inset 2px 0 var(--accent)}
.branch-row[data-linked=true] .branch-name,.causal-steps button[aria-pressed=true]{color:var(--accent)}
`
