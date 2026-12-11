import type { ChaosRule } from "../core/inspector/Chaos"
import type { RouterInspectionSnapshot } from "../core/inspector/Inspector"
import { buildSsrWaterfall } from "../core/inspector/Diagnostics"
import type { RouterEvent } from "../core/journal/Event"
import { icon } from "./Icons"
import { renderJson } from "./JsonView"

export type MakeEl = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string) => HTMLElementTagNameMap[K]

export interface TabActions {
  readonly invalidate: (key: string) => void
  readonly simulateInvalidate: (key: string) => void
  readonly setChaosRule: (rule: ChaosRule) => void
  readonly removeChaosRule: (id: string) => void
  readonly clearChaosRules: () => void
  readonly releaseHeld: (id: string) => void
  readonly releaseAllHeld: () => void
  readonly refresh: () => void
  readonly copyVitest?: (() => void) | undefined
}

const fmtLeft = (ms: number): string => {
  if (ms <= 0) return "stale"
  if (ms < 1000) return `${ms}ms left`
  return `${Math.round(ms / 1000)}s left`
}

/** Cache tab (03-cache.png): summary bar, freshness bars, expandable BUILT FROM → KEY → DEPENDENTS diagram. */
export const renderCacheTab = (
  document: Document,
  make: MakeEl,
  snapshot: RouterInspectionSnapshot | null,
  impacted: ReadonlySet<string>,
  expandedKeys: Set<string>,
  onToggleExpand: (key: string) => void,
  actions: TabActions,
): HTMLElement => {
  const wrap = make("div")
  const entries = snapshot?.cache ?? []
  const freshCount = entries.filter((e) => !e.stale).length
  const staleCount = entries.length - freshCount
  const retainedCount = entries.filter((e) => e.retained).length

  const summary = make("div", "summary-bar")
  const s1 = make("span")
  s1.append(make("strong", undefined, String(entries.length)), " entries")
  const s2 = make("span")
  s2.append(make("strong", "good", String(freshCount)), " fresh")
  const s3 = make("span")
  s3.append(make("strong", "warn", String(staleCount)), " stale")
  const s4 = make("span")
  s4.append(make("strong", undefined, String(retainedCount)), " retained")
  const refBtn = make("button", "icon-btn")
  refBtn.title = "Refresh cache snapshot"
  refBtn.style.marginLeft = "auto"
  refBtn.append(icon(document, "refresh", 14))
  refBtn.addEventListener("click", actions.refresh)
  summary.append(s1, s2, s3, s4, refBtn)
  wrap.append(summary)

  if (entries.length === 0) {
    wrap.append(make("div", "empty", "No retained cache entries in memory."))
    return wrap
  }

  for (const entry of entries) {
    const isExpanded = expandedKeys.has(entry.key)
    const isImpacted = impacted.has(entry.key)
    const row = make("div", `cache-row${isImpacted ? " impacted" : ""}`)
    const top = make("div", "cache-top")
    const left = make("div")
    left.style.flex = "1"
    left.style.minWidth = "0"
    const keyLine = make("div")
    keyLine.style.display = "flex"
    keyLine.style.alignItems = "center"
    keyLine.style.gap = "6px"
    keyLine.append(make("span", "cache-key", entry.key))
    if (isImpacted) keyLine.append(make("span", "tag-pill warn", "would expire"))
    else if (entry.retained) keyLine.append(make("span", "tag-pill", "retained"))
    left.append(keyLine)
    left.append(make("div", "cache-sub", `v:${entry.version.slice(0, 8)}`))

    const right = make("div", "cache-right")
    right.append(make("div", `fresh-txt${entry.stale ? " stale" : ""}`, entry.stale ? "stale" : fmtLeft(entry.freshLeftMillis)))
    const bar = make("div", "fresh-bar")
    const fill = make("div", `fresh-fill${entry.stale ? " warn" : ""}`)
    const pct = entry.stale ? 0 : Math.min(100, Math.max(8, Math.round((entry.freshLeftMillis / 30_000) * 100)))
    fill.style.width = `${pct}%`
    bar.append(fill)
    right.append(bar)

    const chev = icon(document, isExpanded ? "chevronDown" : "chevronRight", 13)
    chev.style.color = "var(--text-3)"
    top.append(left, right, chev)
    row.append(top)

    row.addEventListener("click", () => onToggleExpand(entry.key))

    if (isExpanded) {
      const diag = make("div", "dep-diagram")
      diag.addEventListener("click", (e) => e.stopPropagation())
      const cols = make("div", "dep-cols")

      const colIn = make("div")
      colIn.append(make("div", "dep-col-title", "BUILT FROM"))
      if (entry.builtFrom.length === 0) colIn.append(make("div", "dep-node", "—"))
      else for (const k of entry.builtFrom) colIn.append(make("div", "dep-node", k))

      const colMid = make("div")
      colMid.append(make("div", "dep-col-title", "KEY"))
      colMid.append(make("div", "dep-node center", entry.key))

      const colOut = make("div")
      colOut.append(make("div", "dep-col-title", "DEPENDENTS"))
      if (entry.dependents.length === 0) colOut.append(make("div", "dep-node", "—"))
      else for (const k of entry.dependents) colOut.append(make("div", "dep-node out", k))

      cols.append(colIn, make("span", "dep-arrow", "→"), colMid, make("span", "dep-arrow", "→"), colOut)
      diag.append(cols)

      if (entry.families.length > 0) {
        const famRow = make("div")
        famRow.style.display = "flex"
        famRow.style.gap = "6px"
        famRow.style.alignItems = "center"
        famRow.style.marginTop = "8px"
        famRow.append(make("span", "cache-sub", "families"))
        for (const f of entry.families) famRow.append(make("span", "tag-pill", f))
        diag.append(famRow)
      }

      if (entry.dependents.length > 0) {
        diag.append(make("div", "impact-note", `Invalidating it expires ${entry.dependents.length} more: ${entry.dependents.join(", ")}`))
      }

      const btns = make("div", "ev-actions")
      btns.style.marginTop = "8px"
      const sim = make("button", "btn-ghost")
      sim.append(icon(document, "target", 13), "Simulate")
      sim.addEventListener("click", () => actions.simulateInvalidate(entry.key))
      const inv = make("button", "btn-danger")
      inv.append(icon(document, "refresh", 13), "Invalidate")
      inv.addEventListener("click", () => actions.invalidate(entry.key))
      btns.append(sim, inv)
      diag.append(btns)
      row.append(diag)
    }

    wrap.append(row)
  }
  return wrap
}

/** Lab tab (04-lab.png): Held calls, natural-language Fault rules builder + toggles, and Optimistic overlays. */
export const renderLabTab = (
  document: Document,
  make: MakeEl,
  snapshot: RouterInspectionSnapshot | null,
  actions: TabActions,
): HTMLElement => {
  const wrap = make("div")
  const held = snapshot?.held ?? []
  const rules = snapshot?.rules ?? []
  const overlays = snapshot?.optimistic ?? []

  // 1. Held calls
  const heldSec = make("div", "sec")
  const heldHead = make("div", "sec-head")
  const hTitle = make("span", "sec-title")
  hTitle.append(icon(document, "pause", 13), "Held calls", make("span", `tag-pill${held.length > 0 ? " warn" : ""}`, String(held.length)))
  heldHead.append(hTitle)
  if (held.length > 0) {
    const relAll = make("button", "btn-warn")
    relAll.style.marginLeft = "auto"
    relAll.append(icon(document, "play", 12), "Release all")
    relAll.addEventListener("click", actions.releaseAllHeld)
    heldHead.append(relAll)
  }
  heldSec.append(heldHead)
  heldSec.append(make("div", "sec-desc", "Frozen until you release them: race a submit against a slow loader."))

  if (held.length === 0) {
    heldSec.append(make("div", "cache-sub", "No loaders or actions currently held."))
  } else {
    const now = Date.now()
    for (const call of held) {
      const card = make("div", "held-card")
      card.append(make("span", `tag-pill ${call.target}`, call.target))
      const info = make("div")
      info.style.flex = "1"
      info.style.minWidth = "0"
      info.append(make("div", "cache-key", call.key))
      const secs = Math.max(0, (now - call.startedAt) / 1000).toFixed(1)
      info.append(make("div", "cache-sub", `${call.route} · held ${secs}s`))
      const playBtn = make("button", "icon-btn")
      playBtn.title = "Release held call"
      playBtn.append(icon(document, "play", 13))
      playBtn.addEventListener("click", () => actions.releaseHeld(call.id))
      card.append(info, playBtn)
      heldSec.append(card)
    }
  }
  wrap.append(heldSec)

  // 2. Fault rules
  const rulesSec = make("div", "sec")
  const rulesHead = make("div", "sec-head")
  const rTitle = make("span", "sec-title")
  rTitle.append(icon(document, "lab", 13), "Fault rules", make("span", "tag-pill", String(rules.length)))
  rulesHead.append(rTitle)
  if (rules.length > 0) {
    const clear = make("button", "icon-btn")
    clear.style.marginLeft = "auto"
    clear.style.width = "auto"
    clear.style.padding = "0 8px"
    clear.textContent = "Clear all"
    clear.addEventListener("click", actions.clearChaosRules)
    rulesHead.append(clear)
  }
  rulesSec.append(rulesHead)

  const builder = make("div", "rule-builder")
  let selectedTarget: "loader" | "action" = "loader"
  let wantHold = false

  const row1 = make("div", "rb-row")
  row1.append("When a")
  const seg = make("div", "seg")
  const btnLoader = make("button", "on", "loader")
  const btnAction = make("button", undefined, "action")
  btnLoader.addEventListener("click", () => {
    selectedTarget = "loader"
    btnLoader.classList.add("on")
    btnAction.classList.remove("on")
  })
  btnAction.addEventListener("click", () => {
    selectedTarget = "action"
    btnAction.classList.add("on")
    btnLoader.classList.remove("on")
  })
  seg.append(btnLoader, btnAction)

  const matchInput = make("input", "rb-input")
  matchInput.style.flex = "1"
  matchInput.style.minWidth = "120px"
  matchInput.placeholder = "route, key, or *"
  matchInput.value = snapshot?.levels.at(-1)?.routeId ?? "*"
  const listId = "er-devtools-match-list"
  matchInput.setAttribute("list", listId)
  const datalist = make("datalist")
  datalist.id = listId
  const seen = new Set<string>()
  const addOpt = (val: string) => {
    if (seen.has(val)) return
    seen.add(val)
    const o = make("option")
    o.value = val
    datalist.append(o)
  }
  for (const l of snapshot?.levels ?? []) addOpt(l.routeId)
  for (const r of snapshot?.routes ?? []) addOpt(r.id)
  addOpt("*")
  row1.append(seg, "matches", matchInput, datalist)

  const row2 = make("div", "rb-row")
  row2.append("then")
  const delayInput = make("input", "rb-input")
  delayInput.type = "number"
  delayInput.placeholder = "delay ms"
  delayInput.style.width = "82px"

  const holdBtn = make("button", "btn-ghost", "+ hold")
  holdBtn.addEventListener("click", () => {
    wantHold = !wantHold
    holdBtn.textContent = wantHold ? "✓ hold" : "+ hold"
    holdBtn.style.borderColor = wantHold ? "var(--warn)" : ""
    holdBtn.style.color = wantHold ? "var(--warn)" : ""
  })

  const failInput = make("input", "rb-input")
  failInput.placeholder = "fail message"
  failInput.style.width = "105px"

  const addBtn = make("button", "btn-primary", "Add rule")
  addBtn.style.marginLeft = "auto"
  addBtn.addEventListener("click", () => {
    const delayVal = delayInput.value.trim() !== "" ? Number(delayInput.value) : undefined
    const failVal = failInput.value.trim() !== "" ? failInput.value.trim() : undefined
    actions.setChaosRule({
      id: `rule-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      target: selectedTarget,
      match: matchInput.value.trim() || "*",
      enabled: true,
      ...(delayVal !== undefined && !Number.isNaN(delayVal) && delayVal > 0 ? { delayMillis: delayVal } : {}),
      ...(wantHold ? { hold: true } : {}),
      ...(failVal !== undefined ? { fail: failVal } : {}),
    })
  })
  row2.append(delayInput, holdBtn, failInput, addBtn)
  builder.append(row1, row2)
  rulesSec.append(builder)

  for (const rule of rules) {
    const isOn = rule.enabled !== false
    const row = make("div", `rule-row${isOn ? "" : " disabled"}`)
    row.append(make("span", `tag-pill ${rule.target}`, rule.target))
    row.append(make("span", "cache-key", rule.match))
    if (rule.delayMillis !== undefined) row.append(make("span", "tag-pill", `delay +${rule.delayMillis}ms`))
    if (rule.hold) row.append(make("span", "tag-pill warn", "hold"))
    if (rule.fail) row.append(make("span", "tag-pill bad", `fail · "${rule.fail}"`))
    const sw = make("button", `switch${isOn ? " on" : ""}`)
    sw.title = isOn ? "Disable rule" : "Enable rule"
    sw.addEventListener("click", () => actions.setChaosRule({ ...rule, enabled: !isOn }))
    const del = make("button", "icon-btn")
    del.title = "Remove rule"
    del.append(icon(document, "trash", 13))
    del.addEventListener("click", () => actions.removeChaosRule(rule.id))
    row.append(sw, del)
    rulesSec.append(row)
  }
  wrap.append(rulesSec)

  // 3. Optimistic overlays
  const optSec = make("div", "sec")
  const optHead = make("div", "sec-head")
  const oTitle = make("span", "sec-title")
  oTitle.append(icon(document, "layers", 13), "Optimistic overlays", make("span", "tag-pill", String(overlays.length)))
  optHead.append(oTitle)
  optSec.append(optHead)

  if (overlays.length === 0) {
    optSec.append(make("div", "cache-sub", "No pending optimistic overlays on screen."))
  } else {
    for (const ov of overlays) {
      const card = make("div", "opt-card")
      const top = make("div", "cache-top")
      top.append(make("span", "cache-key", ov.key), make("span", "cache-sub", `epoch ${ov.epoch}`))
      card.append(top)
      const chain = make("div", "opt-chain")
      chain.append(make("span", "tag-pill", "base"))
      for (const run of ov.runs) {
        chain.append(make("span", "dep-arrow", "›"), make("span", `tag-pill ${run.kept ? "good" : "warn"}`, `#${run.id} ${run.kept ? "kept" : "pending"}`))
      }
      card.append(chain)
      card.append(renderJson(document, { base: ov.base, shown: ov.shown }, "Base → Shown"))
      optSec.append(card)
    }
  }
  wrap.append(optSec)
  return wrap
}

/** Routes & Hydration tab (05-routes.png): connected branch tree + Hydration waterfall & checklist. */
export const renderRoutesTab = (
  document: Document,
  make: MakeEl,
  snapshot: RouterInspectionSnapshot | null,
  events: ReadonlyArray<RouterEvent>,
): HTMLElement => {
  const wrap = make("div")

  const branchSec = make("div", "sec")
  const bHead = make("div", "sec-head")
  const bTitle = make("span", "sec-title")
  bTitle.append(icon(document, "branch", 13), "Active branch")
  const bRight = make("span", "cache-sub", `screen: ${snapshot?.screen ?? "—"}`)
  bRight.style.marginLeft = "auto"
  bHead.append(bTitle, bRight)
  branchSec.append(bHead)

  const levels = snapshot?.levels ?? []
  if (levels.length === 0) {
    branchSec.append(make("div", "empty", "No active route levels mounted."))
  } else {
    levels.forEach((level, idx) => {
      const node = make("div", "tree-node")
      node.style.marginLeft = `${idx * 14}px`
      node.append(make("span", `tree-dot${level.kind === "page" ? " page" : ""}`))
      const line = make("div", "cache-top")
      line.append(make("span", "cache-key", level.routeId), make("span", "tag-pill", level.kind))
      if (level.guarded) {
        const g = make("span", "tag-pill good")
        g.style.display = "inline-flex"
        g.style.alignItems = "center"
        g.style.gap = "4px"
        g.append(icon(document, "shield", 11), "guarded")
        line.append(g)
      }
      node.append(line)
      node.append(make("div", "cache-sub", level.key))
      if (level.serviceKeys.length > 0) {
        const svcs = make("div", "opt-chain")
        svcs.style.margin = "5px 0 0"
        svcs.append(icon(document, "box", 12))
        for (const s of level.serviceKeys) svcs.append(make("span", "tag-pill", s))
        node.append(svcs)
      }
      branchSec.append(node)
    })
  }
  wrap.append(branchSec)

  // Hydration section
  const hydSec = make("div", "sec")
  const hydrations = events.filter((e) => e._tag === "HydrationDecided")
  const serverEvents = events.filter((e) => e.origin === "server")
  const hHead = make("div", "sec-head")
  const hTitle = make("span", "sec-title")
  hTitle.append(icon(document, "droplet", 13), "Hydration")
  hHead.append(hTitle, make("span", "cache-sub", `${serverEvents.length} server events`))
  hydSec.append(hHead)

  if (hydrations.length === 0) {
    hydSec.append(make("div", "cache-sub", "No SSR hydration recorded in this session."))
  } else {
    const latest = hydrations.at(-1)!
    if (latest._tag === "HydrationDecided") {
      const card = make("div", `hyd-card${latest.adopted ? "" : " bad"}`)
      card.append(make("div", "cache-key", latest.adopted ? "Adopted the server's screen" : `Rejected server screen (${latest.reason})`))
      card.append(make("div", "cache-sub", `${latest.entries} entries reused · render ${latest.render || "none"} · ${latest.pending} pending`))
      hydSec.append(card)

      const waterfall = buildSsrWaterfall(events)
      const wf = make("div", "wf-box")
      const scaleRow = make("div", "wf-row")
      const scaleTrack = make("div", "tl-scale")
      scaleTrack.append(
        make("span", undefined, "0ms"),
        make("span", undefined, `${Math.round(waterfall.totalMs / 2)}ms`),
        make("span", undefined, `${waterfall.totalMs}ms`),
      )
      scaleRow.append(make("span", undefined, ""), scaleTrack)
      wf.append(scaleRow)

      const lanes: ReadonlyArray<readonly ["server" | "hydration" | "client", string]> = [
        ["server", `server`],
        ["hydration", `hydrate`],
        ["client", `client`],
      ]
      for (const [laneId, laneLabel] of lanes) {
        const laneSpans = waterfall.spans.filter((s) => s.lane === laneId)
        const laneRow = make("div", "wf-row")
        const track = make("div", "wf-track")
        for (const span of laneSpans) {
          const seg = make("div", "wf-seg")
          const leftPct = Math.min(96, Math.max(0, (span.offsetMs / waterfall.totalMs) * 100))
          const widthPct = Math.min(100 - leftPct, Math.max(3, (span.durationMs / waterfall.totalMs) * 100))
          seg.style.left = `${leftPct}%`
          seg.style.width = `${widthPct}%`
          seg.style.background = span.tone === "bad"
            ? "var(--bad)"
            : span.tone === "warn"
            ? "var(--k-load)"
            : span.kind === "cache"
            ? "var(--k-cache)"
            : "var(--good)"
          seg.title = `${span.label}: ${span.detail}`
          track.append(seg)
        }
        laneRow.append(make("span", undefined, laneLabel), track)
        wf.append(laneRow)
      }
      const wfMeta = make("div", "cache-sub")
      wfMeta.style.marginTop = "6px"
      wfMeta.textContent = `SSR: ${waterfall.serverMs}ms · Client follow-up: ${waterfall.clientMs}ms · ${waterfall.spans.length} measured spans`
      wf.append(wfMeta)
      hydSec.append(wf)

      const checks = [
        [latest.adopted, `href ${latest.href} ${latest.adopted ? "matches the server's" : `rejected (${latest.reason})`}`],
        [latest.entries > 0, `${latest.entries} shipped cache entries decoded`],
        [latest.pending === 0, latest.pending === 0 ? "all initial entries arrived before hydration" : `${latest.pending} pending streamed entries`],
      ] as const
      for (const [ok, text] of checks) {
        const line = make("div", "cache-sub")
        line.style.display = "flex"
        line.style.alignItems = "center"
        line.style.gap = "6px"
        line.style.marginBottom = "4px"
        line.style.color = ok ? "var(--good)" : "var(--warn)"
        line.append(icon(document, ok ? "check" : "clock", 12), text)
        hydSec.append(line)
      }
    }
  }
  wrap.append(hydSec)
  return wrap
}

/** Agent tab (pop-out rail): shows live Vite Dev Bridge HTTP endpoints for CLIs & AI agents. */
export const renderAgentTab = (
  document: Document,
  make: MakeEl,
  origin: string,
  actions: TabActions,
): HTMLElement => {
  const wrap = make("div", "sec")
  const head = make("div", "sec-head")
  const title = make("span", "sec-title")
  title.append(icon(document, "terminal", 14), "Agent & CLI Bridge")
  head.append(title)
  wrap.append(head)
  wrap.append(make("div", "sec-desc", "Live endpoints exposed by the Vite devtoolsBridge() plugin for CLIs, test runners, and AI agents."))

  const base = `${origin}/__effect_router/devtools`
  const endpoints = [
    ["GET", `${base}/journal`, "Live ring buffer of Schema-typed RouterEvents (?since=&limit=)"],
    ["GET", `${base}/snapshot`, "Current routes, scopes, cache graph, overlays & Chaos state"],
    ["GET", `${base}/recording`, "Session Recording JSON for Replay.drive()"],
    ["GET", `${base}/test`, "Generated deterministic Vitest regression test"],
    ["POST", `${base}/command`, "Send BridgeCommand (Invalidate, Navigate, Travel, Chaos)"],
  ] as const
  for (const [method, url, desc] of endpoints) {
    const card = make("div", "opt-card")
    const top = make("div", "cache-top")
    top.append(make("span", `tag-pill ${method === "POST" ? "warn" : "good"}`, method), make("span", "cache-key", url))
    card.append(top, make("div", "cache-sub", desc))
    wrap.append(card)
  }

  if (actions.copyVitest) {
    const btn = make("button", "btn-ghost")
    btn.append(icon(document, "lab", 13), "Copy as Vitest test")
    btn.addEventListener("click", actions.copyVitest)
    wrap.append(btn)
  }
  return wrap
}
