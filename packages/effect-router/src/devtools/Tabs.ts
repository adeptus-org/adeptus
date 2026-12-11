import type { ChaosRule } from "../core/inspector/Chaos"
import type { RouterInspectionSnapshot } from "../core/inspector/Inspector"
import type { RouterEvent } from "../core/journal/Event"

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
}

/** Renders the Cache Dependency Graph tab: entries, freshness, builtFrom/dependents, and cascade simulation. */
export const renderCacheTab = (
  make: MakeEl,
  snapshot: RouterInspectionSnapshot | null,
  impacted: ReadonlySet<string>,
  actions: TabActions,
): HTMLElement => {
  const wrap = make("div", "section")
  const head = make("div", "form-row")
  head.append(make("h3", undefined, `Cache Dependency Graph (${snapshot?.cache.length ?? 0})`))
  const refresh = make("button", "chip", "refresh")
  refresh.addEventListener("click", actions.refresh)
  head.append(refresh)
  wrap.append(head)

  if (!snapshot || snapshot.cache.length === 0) {
    wrap.append(make("div", "empty", "No retained cache entries in memory."))
    return wrap
  }

  for (const entry of snapshot.cache) {
    const card = make("div", `card${impacted.has(entry.key) ? " impacted" : ""}`)
    const row = make("div", "card-head")
    row.append(make("span", "card-key", entry.key))
    row.append(make("span", `badge ${entry.stale ? "warn" : "good"}`, entry.stale ? "stale" : `fresh ${entry.freshLeftMillis}ms`))
    if (entry.retained) row.append(make("span", "badge", "retained"))
    const sim = make("button", "chip", "simulate")
    sim.addEventListener("click", () => actions.simulateInvalidate(entry.key))
    const inv = make("button", "chip", "invalidate")
    inv.addEventListener("click", () => actions.invalidate(entry.key))
    row.append(sim, inv)
    card.append(row)

    if (entry.builtFrom.length > 0) {
      card.append(make("div", "meta", `builtFrom → ${entry.builtFrom.join(", ")}`))
    }
    if (entry.dependents.length > 0) {
      card.append(make("div", "meta", `dependents ← ${entry.dependents.join(", ")}`))
    }
    if (entry.families.length > 0) {
      card.append(make("div", "meta", `families: ${entry.families.join(", ")}`))
    }
    wrap.append(card)
  }
  return wrap
}

/** Renders the Optimistic Overlays + Chaos & Concurrency Lab tab. */
export const renderChaosTab = (
  make: MakeEl,
  snapshot: RouterInspectionSnapshot | null,
  actions: TabActions,
): HTMLElement => {
  const container = make("div")

  // 1. Live Optimistic Overlays
  const optSection = make("div", "section")
  optSection.append(make("h3", undefined, `Optimistic Overlays (${snapshot?.optimistic.length ?? 0})`))
  if (!snapshot || snapshot.optimistic.length === 0) {
    optSection.append(make("div", "meta", "No pending optimistic overlays on screen."))
  } else {
    for (const overlay of snapshot.optimistic) {
      const card = make("div", "card")
      const head = make("div", "card-head")
      head.append(
        make("span", "card-key", overlay.key),
        make("span", "badge warn", `depth ${overlay.depth}`),
        make("span", "badge", `epoch ${overlay.epoch}`),
      )
      card.append(head)
      card.append(make("div", "meta", `runs: ${overlay.runs.map((r) => `#${r.id}(${r.kept ? "kept" : "pending"})`).join(" → ")}`))
      card.append(make("pre", undefined, JSON.stringify({ base: overlay.base, shown: overlay.shown }, null, 2)))
      optSection.append(card)
    }
  }
  container.append(optSection)

  // 2. Held Calls Queue
  const heldSection = make("div", "section")
  const heldHead = make("div", "form-row")
  heldHead.append(make("h3", undefined, `Held Calls (${snapshot?.held.length ?? 0})`))
  if (snapshot && snapshot.held.length > 0) {
    const releaseAll = make("button", "chip warn", "release all")
    releaseAll.addEventListener("click", actions.releaseAllHeld)
    heldHead.append(releaseAll)
  }
  heldSection.append(heldHead)
  if (!snapshot || snapshot.held.length === 0) {
    heldSection.append(make("div", "meta", "No loaders or actions currently frozen."))
  } else {
    for (const call of snapshot.held) {
      const card = make("div", "card impacted")
      const row = make("div", "card-head")
      row.append(
        make("span", "badge warn", call.target),
        make("span", "card-key", `${call.route} · ${call.key}`),
      )
      const btn = make("button", "chip on", "release")
      btn.addEventListener("click", () => actions.releaseHeld(call.id))
      row.append(btn)
      card.append(row)
      heldSection.append(card)
    }
  }
  container.append(heldSection)

  // 3. Chaos Rules Form & Active Rules
  const rulesSection = make("div", "section")
  rulesSection.append(make("h3", undefined, `Chaos & Fault Injection (${snapshot?.rules.length ?? 0})`))
  const form = make("div", "form-row")
  const target = make("select")
  target.append(make("option", undefined, "loader"), make("option", undefined, "action"))
  const match = make("input")
  match.placeholder = "route, key, or *"
  match.value = "*"
  match.size = 14
  const delay = make("input")
  delay.type = "number"
  delay.placeholder = "delay ms"
  delay.style.width = "76px"
  const fail = make("input")
  fail.placeholder = "fail message"
  fail.size = 12
  const holdLabel = make("label")
  const hold = make("input")
  hold.type = "checkbox"
  holdLabel.append(hold, " hold")
  const addBtn = make("button", "chip on", "+ rule")
  addBtn.addEventListener("click", () => {
    const delayVal = delay.value.trim() !== "" ? Number(delay.value) : undefined
    const failVal = fail.value.trim() !== "" ? fail.value.trim() : undefined
    actions.setChaosRule({
      id: `rule-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      target: target.value === "action" ? "action" : "loader",
      match: match.value.trim() || "*",
      ...(delayVal !== undefined && !Number.isNaN(delayVal) ? { delayMillis: delayVal } : {}),
      ...(hold.checked ? { hold: true } : {}),
      ...(failVal !== undefined ? { fail: failVal } : {}),
    })
  })
  form.append(target, match, delay, fail, holdLabel, addBtn)
  if (snapshot && snapshot.rules.length > 0) {
    const clear = make("button", "chip danger", "clear rules")
    clear.addEventListener("click", actions.clearChaosRules)
    form.append(clear)
  }
  rulesSection.append(form)

  for (const rule of snapshot?.rules ?? []) {
    const card = make("div", "card")
    const row = make("div", "card-head")
    row.append(
      make("span", "badge", rule.target),
      make("span", "card-key", rule.match),
    )
    if (rule.delayMillis !== undefined) row.append(make("span", "badge", `+${rule.delayMillis}ms`))
    if (rule.hold) row.append(make("span", "badge warn", "hold"))
    if (rule.fail) row.append(make("span", "badge bad", `fail: ${rule.fail}`))
    const del = make("button", "chip", "remove")
    del.addEventListener("click", () => actions.removeChaosRule(rule.id))
    row.append(del)
    card.append(row)
    rulesSection.append(card)
  }
  container.append(rulesSection)
  return container
}

/** Renders the Routes, Scopes & SSR Hydration tab. */
export const renderRoutesTab = (
  make: MakeEl,
  snapshot: RouterInspectionSnapshot | null,
  events: ReadonlyArray<RouterEvent>,
): HTMLElement => {
  const container = make("div")

  const branchSection = make("div", "section")
  branchSection.append(make("h3", undefined, `Active Route Branch (${snapshot?.href ?? "—"} · ${snapshot?.screen ?? "—"})`))
  if (!snapshot || snapshot.levels.length === 0) {
    branchSection.append(make("div", "meta", "No active route levels mounted."))
  } else {
    for (const level of snapshot.levels) {
      const card = make("div", "card")
      const row = make("div", "card-head")
      row.append(
        make("span", "badge", level.kind),
        make("span", "card-key", level.routeId),
        make("span", `badge ${level.guarded ? "good" : ""}`, level.guarded ? "guarded scope" : "unguarded"),
      )
      card.append(row)
      card.append(make("div", "meta", `key: ${level.key}`))
      if (level.serviceKeys.length > 0) {
        card.append(make("div", "meta", `services: ${level.serviceKeys.join(", ")}`))
      }
      branchSection.append(card)
    }
  }
  container.append(branchSection)

  // SSR Hydration & Server Journal summary
  const ssrSection = make("div", "section")
  const hydrations = events.filter((e) => e._tag === "HydrationDecided")
  const serverEvents = events.filter((e) => e.origin === "server")
  ssrSection.append(make("h3", undefined, `SSR Hydration & Server Timeline (${serverEvents.length} server events)`))
  if (hydrations.length === 0 && serverEvents.length === 0) {
    ssrSection.append(make("div", "meta", "No SSR hydration events recorded in this session."))
  } else {
    for (const h of hydrations) {
      if (h._tag !== "HydrationDecided") continue
      const card = make("div", "card")
      const row = make("div", "card-head")
      row.append(
        make("span", `badge ${h.adopted ? "good" : "bad"}`, h.adopted ? "adopted" : "rejected"),
        make("span", "card-key", h.href),
      )
      card.append(row)
      card.append(make("div", "meta", `reason: ${h.reason} · render: ${h.render || "none"} · entries: ${h.entries} · pending: ${h.pending}`))
      ssrSection.append(card)
    }
  }
  container.append(ssrSection)
  return container
}
