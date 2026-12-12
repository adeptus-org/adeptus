import { Boolean as Bool, Effect, Option, SubscriptionRef } from "effect"
import { Inspector } from "effect-router"
import { Page } from "effect-router/web"
import { Accordion, Tree } from "effect-router-ui"
import { buildReproPack, parseReproPack } from "../ReproPack"
import { DevtoolsStore } from "../Store"
import type { NetworkProfile } from "../Store"
import { svgIcon } from "./Icons"

/** Cache tab: retained entries powered by `effect-router-ui` `Accordion`. */
export const CacheTab = Page.component(
  {
    uses: { store: DevtoolsStore },
    follows: ({ store }) => ({
      snapshot: store.snapshot,
      snapshotAt: store.snapshotAt,
      now: store.now,
      impacted: store.impactedKeys,
      accTick: store.cacheAccordion.tick,
    }),
  },
  (_props: {}, { store }, ui, { snapshot, snapshotAt, now, impacted }) => {
    if (!snapshot) {
      return ui.el("div", { class: "empty" }, "Waiting for router snapshot…")
    }
    const elapsed = Math.max(0, now - snapshotAt)
    const entries = snapshot.cache
    const liveEntries = entries.map((e) => {
      const liveFresh = Math.max(0, e.freshLeftMillis - elapsed)
      const isStale = e.stale || liveFresh <= 0
      const pct = e.freshLeftMillis > 0 ? Math.min(100, Math.max(0, Math.round((liveFresh / e.freshLeftMillis) * 100))) : 0
      return { entry: e, liveFresh, isStale, pct }
    })
    const freshCount = liveEntries.filter((e) => !e.isStale).length
    const staleCount = liveEntries.length - freshCount

    return ui.el(
      "div",
      { class: "sec" },
      ui.el(
        "div",
        { class: "sec-head" },
        ui.el("span", { class: "sec-title" }, "Cache entries"),
        ui.el("span", { class: "tag-pill good" }, `${freshCount} fresh`),
        ui.el("span", { class: "tag-pill warn" }, `${staleCount} stale`),
        ui.el(
          "button",
          {
            class: "btn-ghost",
            type: "button",
            style: "margin-left:auto",
            on: { click: () => store.controls.refreshSnapshot?.() },
          },
          "Refresh",
        ),
      ),
      ui.when(impacted.size > 0, () =>
        ui.el(
          "div",
          { class: "impact-note" },
          `Cascade simulation: ${impacted.size} ${impacted.size === 1 ? "entry" : "entries"} impacted (${Array.from(impacted).slice(0, 4).join(", ")}).`,
        )),
      ui.when(entries.length === 0, () =>
        ui.el("div", { class: "empty" }, "No retained cache entries.")),
      ui.when(entries.length > 0, () =>
        Accordion.Root(
          ui,
          store.cacheAccordion,
          { attrs: { class: "ui-acc" } },
          ...liveEntries.map(({ entry, liveFresh, isStale, pct }) => {
            const isImpacted = impacted.has(entry.key)
            const rk = Inspector.parseReadableKey(entry.key)
            return Accordion.Item(
              ui,
              store.cacheAccordion,
              { slotProps: { value: entry.key }, attrs: { class: `cache-card${isImpacted ? " impacted" : ""}` } },
              Accordion.Header(
                ui,
                store.cacheAccordion,
                { slotProps: { value: entry.key }, attrs: { style: "margin:0" } },
                Accordion.Trigger(
                  ui,
                  store.cacheAccordion,
                  { slotProps: { value: entry.key }, attrs: { class: "cache-head ui-acc-trigger" } },
                  ui.el("span", { class: "cache-key" }, rk.name),
                  ...rk.chips.map((c) => ui.el("span", { class: "span-chip" }, c)),
                  ui.el(
                    "span",
                    {
                      class: Bool.match(isStale, { onTrue: () => "tag-pill warn", onFalse: () => "tag-pill good" }),
                      style: "margin-left:auto",
                    },
                    Bool.match(isStale, {
                      onTrue: () => "stale",
                      onFalse: () => `fresh · ${Inspector.formatMs(liveFresh)}`,
                    }),
                  ),
                ),
              ),
              ui.el(
                "div",
                { class: "life", "aria-hidden": "true" },
                ui.el("div", { class: "life-fresh" }),
                ui.el("div", { class: "life-stale" }),
                ui.el("span", {
                  class: "life-now",
                  style: `left:${Bool.match(isStale, { onTrue: () => 78, onFalse: () => Math.max(4, Math.min(62, Math.round((100 - pct) * 0.62))) })}%`,
                }),
              ),
              Accordion.Panel(
                ui,
                store.cacheAccordion,
                { slotProps: { value: entry.key }, attrs: { class: "dep-grid" } },
                ui.el("div", { class: "dep-col-title" }, `Full key: ${entry.key}`),
                ui.when(entry.builtFrom.length > 0, () =>
                  ui.el("div", { class: "prop-ro" }, `builtFrom: ${entry.builtFrom.join(", ")}`)),
                ui.when(entry.dependents.length > 0, () =>
                  ui.el("div", { class: "prop-ro" }, `dependents: ${entry.dependents.join(", ")}`)),
                ui.el(
                  "div",
                  { class: "ev-actions", style: "margin-top:8px" },
                  ui.el(
                    "button",
                    {
                      class: "btn-ghost",
                      type: "button",
                      on: { click: () => store.controls.invalidate(entry.key) },
                    },
                    "Invalidate",
                  ),
                  ui.when(store.controls.simulateInvalidate !== undefined, () =>
                    ui.el(
                      "button",
                      {
                        class: "btn-ghost",
                        type: "button",
                        on: { click: () => store.controls.simulateInvalidate?.(entry.key) },
                      },
                      "Simulate cascade",
                    )),
                ),
              ),
            )
          }),
        )),
    )
  },
)

/** Lab tab: Network profiles (Slow 3G 1-click), Chaos rules, held requests, and optimistic overlays. */
export const LabTab = Page.component(
  {
    uses: { store: DevtoolsStore },
    follows: ({ store }) => ({
      snapshot: store.snapshot,
      networkProfile: store.networkProfile,
    }),
  },
  (_props: {}, { store }, ui, { snapshot, networkProfile }) => {
    const rules = snapshot?.rules ?? []
    const held = snapshot?.held ?? []
    const optimistic = snapshot?.optimistic ?? []
    const profiles: ReadonlyArray<{ readonly id: NetworkProfile; readonly name: string; readonly sub: string }> = [
      { id: "off", name: "Off", sub: "real network" },
      { id: "fast-3g", name: "Fast 3G", sub: "+150ms" },
      { id: "slow-3g", name: "Slow 3G", sub: "+800ms" },
      { id: "offline", name: "Offline", sub: "every load fails" },
    ]

    return ui.el(
      "div",
      { class: "sec" },
      ui.when(networkProfile !== "off", () =>
        ui.el(
          "div",
          { class: "net-banner" },
          svgIcon(ui, "clock", 14),
          ui.el(
            "span",
            { class: "net-banner-txt" },
            networkProfile === "slow-3g"
              ? "Slow 3G is on · every loader +800ms"
              : networkProfile === "fast-3g"
              ? "Fast 3G is on · every loader +150ms"
              : "Offline mode is on · every loader fails",
          ),
          ui.el(
            "button",
            {
              class: "btn-warn",
              type: "button",
              style: "margin-left:auto",
              on: { click: () => store.setNetworkProfile("off") },
            },
            "Turn off",
          ),
        )),
      ui.el(
        "div",
        { class: "net-card" },
        ui.el(
          "div",
          { class: "net-card-head" },
          ui.el("span", { class: "sec-title" }, "Network profile"),
          ui.el("span", { class: "prop-ro" }, "applies to all loaders"),
        ),
        ui.el(
          "div",
          { class: "net-grid" },
          ...profiles.map((p) =>
            ui.el(
              "button",
              {
                class: networkProfile === p.id ? "net-opt active" : "net-opt",
                type: "button",
                on: { click: () => store.setNetworkProfile(p.id) },
              },
              ui.el("span", { class: "net-opt-name" }, p.name),
              ui.el("span", { class: "net-opt-sub" }, p.sub),
            )),
        ),
      ),
      ui.el(
        "div",
        { class: "sec-head" },
        ui.el("span", { class: "sec-title" }, `Chaos rules (${rules.length})`),
        ui.when(rules.length > 0, () =>
          ui.el(
            "button",
            {
              class: "btn-danger",
              type: "button",
              style: "margin-left:auto",
              on: { click: () => store.controls.clearChaosRules?.() },
            },
            "Clear all",
          )),
      ),
      ui.when(rules.length === 0, () =>
        ui.el("div", { class: "empty" }, "No active chaos rules. Arm Hold / +1.5s / Fail from Element X-Ray.")),
      ...rules.map((rule) =>
        ui.el(
          "div",
          { class: "cache-card" },
          ui.el(
            "div",
            { class: "cache-head" },
            ui.el("span", { class: "cache-key" }, rule.match),
            ui.el("span", { class: "tag-pill" }, rule.target),
            ui.when(rule.hold === true, () => ui.el("span", { class: "tag-pill warn" }, "hold")),
            ui.when((rule.delayMillis ?? 0) > 0, () => ui.el("span", { class: "tag-pill" }, `+${rule.delayMillis}ms`)),
            ui.when(rule.fail !== undefined, () => ui.el("span", { class: "tag-pill bad" }, `fail: ${rule.fail}`)),
            ui.el(
              "button",
              {
                class: "btn-ghost",
                type: "button",
                style: "margin-left:auto",
                on: { click: () => store.controls.removeChaosRule?.(rule.id) },
              },
              "Remove",
            ),
          ),
        )),
      ui.el(
        "div",
        { class: "sec-head", style: "margin-top:16px" },
        ui.el("span", { class: "sec-title" }, `Held in flight (${held.length})`),
        ui.when(held.length > 0, () =>
          ui.el(
            "button",
            {
              class: "btn-warn",
              type: "button",
              style: "margin-left:auto",
              on: { click: () => store.controls.releaseAllHeld?.() },
            },
            "Release all",
          )),
      ),
      ui.when(held.length === 0, () =>
        ui.el("div", { class: "prop-ro" }, "No loaders or actions currently paused.")),
      ...held.map((call) =>
        ui.el(
          "div",
          { class: "cache-card held-card" },
          ui.el(
            "div",
            { class: "cache-head" },
            ui.el("span", { class: "cache-key" }, `${call.route} · ${call.key}`),
            ui.el("span", { class: "tag-pill warn" }, call.target),
            ui.el(
              "button",
              {
                class: "btn-warn",
                type: "button",
                style: "margin-left:auto",
                on: { click: () => store.controls.releaseHeld?.(call.id) },
              },
              "Release",
            ),
          ),
        )),
      ui.when(optimistic.length > 0, () =>
        ui.el(
          "div",
          { class: "sec", style: "padding:12px 0 0" },
          ui.el("div", { class: "sec-title" }, `Optimistic overlays (${optimistic.length})`),
          ...optimistic.map((opt) =>
            ui.el(
              "div",
              { class: "cache-card" },
              ui.el(
                "div",
                { class: "cache-head" },
                ui.el("span", { class: "cache-key" }, Inspector.parseReadableKey(opt.key).name),
                ui.el("span", { class: "tag-pill" }, `depth ${opt.depth} · epoch ${opt.epoch}`),
              ),
            )),
        )),
    )
  },
)

/** Routes tab: mounted route tree, active levels, and SSR hydration status. */
export const RoutesTab = Page.component(
  {
    uses: { store: DevtoolsStore },
    follows: ({ store }) => ({
      snapshot: store.snapshot,
      snapshotAt: store.snapshotAt,
      now: store.now,
      rawEvents: store.rawEvents,
      previewRouteId: store.previewRouteId,
    }),
  },
  (_props: {}, { store }, ui, { snapshot, snapshotAt, now, rawEvents, previewRouteId }) => {
    if (!snapshot) return ui.el("div", { class: "empty" }, "Waiting for router snapshot…")
    const elapsed = Math.max(0, now - snapshotAt)
    const activeIds = new Set(snapshot.levels.map((l) => l.routeId))
    const hydrations = rawEvents.filter((e) => e._tag === "HydrationDecided")
    const lastHydration = hydrations.at(-1)
    const previewRoute = (snapshot.routes ?? []).find((r) => r.id === previewRouteId)
      ?? (snapshot.routes ?? []).find((r) => !activeIds.has(r.id))
      ?? (snapshot.routes ?? [])[0]
    const pastLoadsFor = (routeId: string) =>
      rawEvents.filter(
        (e): e is Extract<typeof rawEvents[number], { readonly _tag: "LoaderEnded" }> =>
          e._tag === "LoaderEnded" && e.route === routeId && e.outcome === "success",
      )
    return ui.el(
      "div",
      { class: "sec" },
      ui.when(lastHydration !== undefined, () =>
        ui.el(
          "div",
          { class: "cache-card", style: "margin-bottom:12px" },
          ui.el(
            "div",
            { class: "cache-head" },
            ui.el("span", { class: "cache-key" }, "SSR Hydration"),
            ui.el(
              "span",
              { class: lastHydration && lastHydration._tag === "HydrationDecided" && lastHydration.adopted ? "tag-pill good" : "tag-pill bad" },
              lastHydration && lastHydration._tag === "HydrationDecided"
                ? (lastHydration.adopted ? `adopted · ${lastHydration.entries} entries` : lastHydration.reason)
                : "",
            ),
          ),
        )),
      ui.el("div", { class: "sec-title", style: "margin-bottom:8px" }, `Active levels (${snapshot.levels.length})`),
      ...snapshot.levels.map((lvl) =>
        ui.el(
          "div",
          { class: "cache-card" },
          ui.el(
            "div",
            { class: "cache-head" },
            ui.el("span", { class: "cache-key" }, lvl.routeId),
            ui.el("span", { class: "tag-pill" }, lvl.kind),
            ui.when(lvl.guarded, () => ui.el("span", { class: "tag-pill good" }, "guarded")),
          ),
          ui.el("div", { class: "prop-ro", style: "padding:0 10px 8px" }, lvl.key),
        )),
      ui.el("div", { class: "sec-title", style: "margin:14px 0 8px" }, `Route tree (${(snapshot.routes ?? []).length})`),
      Tree.Root(
        ui,
        store.routeTree,
        { attrs: { class: "anc-tree", "aria-label": "Mounted route tree" } },
        ...(snapshot.routes ?? []).map((r) => {
          const isActive = activeIds.has(r.id)
          const level = snapshot.levels.find((l) => l.routeId === r.id)
          const matchedCache = level
            ? snapshot.cache.find((c) => c.key === level.key)
            : snapshot.cache.find((c) => c.key.includes(r.id))
          const liveFresh = matchedCache ? Math.max(0, matchedCache.freshLeftMillis - elapsed) : 0
          const preview = matchedCache
            ? Bool.match(matchedCache.stale || liveFresh <= 0, {
              onTrue: () => ({ cls: "tag-pill warn", label: "stale · bg refresh" }),
              onFalse: () => ({ cls: "tag-pill good", label: `cache hit · ${Inspector.formatMs(liveFresh)}` }),
            })
            : { cls: "tag-pill", label: "network load" }
          const canNavigate = !r.path.includes(":") && store.controls.navigate !== undefined
          return Tree.Item(
            ui,
            store.routeTree,
            {
              slotProps: { id: r.id, level: 1 },
              attrs: {
                class: previewRoute?.id === r.id ? "cache-card selected" : "cache-card",
                style: "margin-bottom:6px",
                on: {
                  mouseenter: () => SubscriptionRef.set(store.previewRouteId, r.id),
                  click: () => SubscriptionRef.set(store.previewRouteId, r.id),
                },
              },
            },
            ui.el(
              "div",
              { class: "cache-head" },
              ui.el("span", { class: "cache-key" }, r.id),
              ui.when(isActive, () => ui.el("span", { class: "tag-pill good" }, "active")),
              ui.el("span", { class: preview.cls }, preview.label),
              ui.el("span", { class: "prop-ro", style: "margin-left:auto" }, r.path),
              ui.when(canNavigate, () =>
                ui.el(
                  "button",
                  {
                    class: "btn-ghost",
                    type: "button",
                    style: "padding:3px 7px;font-size:10.5px",
                    on: {
                      click: (e) => {
                        e.stopPropagation()
                        store.controls.navigate?.(r.path)
                      },
                    },
                  },
                  "Go",
                )),
            ),
          )
        }),
      ),
      ui.when(previewRoute !== undefined, () => {
        const r = previewRoute!
        const lvl = snapshot.levels.find((l) => l.routeId === r.id)
        const cacheHit = lvl
          ? snapshot.cache.find((c) => c.key === lvl.key)
          : snapshot.cache.find((c) => c.key.includes(r.id))
        const liveFresh = cacheHit ? Math.max(0, cacheHit.freshLeftMillis - elapsed) : 0
        const isFresh = cacheHit !== undefined && !cacheHit.stale && liveFresh > 0
        const past = pastLoadsFor(r.id)
        const avgMs = past.length > 0 ? Math.round(past.reduce((s, e) => s + e.millis, 0) / past.length) : 120
        const canGo = !r.path.includes(":") && store.controls.navigate !== undefined
        return ui.el(
          "div",
          { class: "whatif-card" },
          ui.el(
            "div",
            { class: "whatif-head" },
            ui.el("span", { class: "whatif-title" }, `If you go to ${r.path} now`),
            ui.when(past.length > 0, () => ui.el("span", { class: "prop-ro" }, `from ${past.length} past loads`)),
          ),
          ui.el(
            "div",
            { class: "whatif-rows" },
            ui.el(
              "div",
              { class: "whatif-row" },
              ui.el("span", {}, Bool.match(isFresh, { onTrue: () => "1 cache hit", onFalse: () => "0 fresh cache hits" })),
              ui.el("span", { class: "mono" }, Bool.match(isFresh, { onTrue: () => "0ms", onFalse: () => "—" })),
            ),
            ui.el(
              "div",
              { class: "whatif-row" },
              ui.el("span", {}, Bool.match(isFresh, { onTrue: () => "0 network loads", onFalse: () => `1 network load (${r.id})` })),
              ui.el("span", { class: "mono" }, Bool.match(isFresh, { onTrue: () => "0ms", onFalse: () => `~${Inspector.formatMs(avgMs)}` })),
            ),
          ),
          ui.el(
            "div",
            { class: "whatif-note" },
            Bool.match(isFresh, {
              onTrue: () => `Instant commit: cache is fresh for ${Inspector.formatMs(liveFresh)}.`,
              onFalse: () => cacheHit
                ? "Serves stale cache immediately and revalidates in the background."
                : `Estimated network fetch ~${Inspector.formatMs(avgMs)} before commit.`,
            }),
          ),
          ui.when(canGo, () =>
            ui.el(
              "div",
              { class: "ev-actions", style: "margin-top:8px" },
              ui.el(
                "button",
                { class: "btn-primary", type: "button", on: { click: () => store.controls.navigate?.(r.path) } },
                `Go to ${r.path}`,
              ),
            )),
        )
      }),
      ui.el(
        "div",
        { class: "ev-actions", style: "margin-top:12px" },
        ui.el(
          "button",
          {
            class: "btn-ghost",
            type: "button",
            on: { click: () => store.controls.refreshSnapshot?.() },
          },
          "Refresh routes",
        ),
      ),
    )
  },
)

/** Agent tab: MCP server status/config (Screen 21), Repro Pack export & drop-to-replay (Screen 20), and Vite bridge curls. */
export const AgentTab = Page.component(
  {
    uses: { store: DevtoolsStore },
    follows: ({ store }) => ({
      rawEvents: store.rawEvents,
      snapshot: store.snapshot,
      replayInfo: store.replayInfo,
    }),
  },
  (_props: {}, { store }, ui, { rawEvents, snapshot, replayInfo }) => {
    const origin = typeof location !== "undefined" ? location.origin : "http://localhost:5174"
    const base = `${origin}/__effect_router/devtools`
    const mcpUrl = `${origin}/__effect_router/mcp`
    const mcpConfig = JSON.stringify({ mcpServers: { "effect-router": { url: mcpUrl } } }, null, 2)
    const mcpTools: ReadonlyArray<readonly [string, "allowed" | "asks"]> = [
      ["get_trace", "allowed"],
      ["get_bottleneck", "allowed"],
      ["get_hydration_report", "allowed"],
      ["navigate", "asks"],
      ["set_chaos_rule", "asks"],
      ["invalidate", "asks"],
    ]

    const loadReproText = (filename: string, text: string) =>
      Option.match(parseReproPack(text), {
        onNone: () => Effect.void,
        onSome: (pack) =>
          Effect.andThen(
            store.replaceEvents(pack.events),
            SubscriptionRef.set(store.replayInfo, {
              filename,
              createdAt: pack.createdAt,
              count: pack.events.length,
            }),
          ),
      })

    return ui.el(
      "div",
      { class: "sec" },
      // Screen 21: MCP Server banner & tools
      ui.el(
        "div",
        { class: "mcp-bar" },
        ui.el("span", { class: "dot-live" }),
        ui.el("span", { class: "sec-title" }, "MCP server"),
        ui.el("span", { class: "prop-ro", style: "overflow:hidden;text-overflow:ellipsis" }, mcpUrl),
        ui.el(
          "button",
          {
            class: "btn-ghost",
            type: "button",
            style: "margin-left:auto",
            on: {
              click: () =>
                Effect.sync(() => {
                  void navigator.clipboard?.writeText(mcpConfig).catch(() => undefined)
                }),
            },
          },
          "Copy config",
        ),
      ),
      ui.el(
        "div",
        { class: "mcp-tools" },
        ...mcpTools.map(([name, mode]) =>
          ui.el(
            "div",
            { class: "mcp-tool-row" },
            ui.el("span", { class: "mono" }, name),
            ui.el("span", { class: mode === "allowed" ? "tag-pill" : "tag-pill warn", style: "margin-left:auto" }, mode),
          )),
      ),
      // Screen 20: Repro Pack export & Drop-to-replay
      ui.el("div", { class: "sec-title", style: "margin:14px 0 8px" }, "Repro pack (.repro.json)"),
      ui.when(replayInfo !== undefined, () =>
        ui.el(
          "div",
          { class: "replay-banner" },
          ui.el("span", { class: "replay-title" }, `Replaying ${replayInfo!.filename} (${replayInfo!.count} events)`),
          ui.el(
            "button",
            {
              class: "btn-ghost",
              type: "button",
              style: "margin-left:auto",
              on: { click: () => SubscriptionRef.set(store.replayInfo, undefined) },
            },
            "Exit",
          ),
        )),
      ui.el(
        "div",
        { class: "repro-grid" },
        ui.el(
          "div",
          { class: "cache-card", style: "padding:10px" },
          ui.el("div", { class: "prop-ro", style: "margin-bottom:8px" }, `${rawEvents.length} events · ${snapshot?.rules.length ?? 0} chaos rules · sensitive fields redacted automatically (email, token, password, secret)`),
          ui.el(
            "div",
            { class: "ev-actions" },
            ui.el(
              "button",
              {
                class: "btn-primary",
                type: "button",
                on: {
                  click: () => {
                    const pack = buildReproPack({ events: rawEvents, snapshot, origin })
                    store.downloadText(`effect-router-${Date.now()}.repro.json`, "application/json", JSON.stringify(pack, null, 2))
                  },
                },
              },
              svgIcon(ui, "download", 12),
              "Save .repro.json",
            ),
            ui.el(
              "button",
              {
                class: "btn-ghost",
                type: "button",
                on: {
                  click: () =>
                    store.controls.vitestTest?.((code) => store.downloadText("effect-router-replay.test.ts", "text/plain", code)),
                },
              },
              "Export Vitest",
            ),
          ),
        ),
        ui.el(
          "div",
          {
            class: "dropzone",
            on: {
              dragover: (e) => {
                e.preventDefault()
                ;(e.currentTarget as HTMLElement).classList.add("over")
              },
              dragleave: (e) => {
                ;(e.currentTarget as HTMLElement).classList.remove("over")
              },
              drop: (e) => {
                e.preventDefault()
                const el = e.currentTarget as HTMLElement
                el.classList.remove("over")
                const file = e.dataTransfer?.files?.[0]
                if (!file) return Effect.void
                return Effect.flatMap(Effect.promise(() => file.text()), (text) => loadReproText(file.name, text))
              },
            },
          },
          ui.el("div", { class: "dropzone-title" }, "Drop .repro.json to replay"),
          ui.el("div", { class: "prop-ro" }, "Loads session timeline offline with zero backend calls"),
        ),
      ),
      ui.el("div", { class: "sec-title", style: "margin:14px 0 8px" }, "HTTP Dev Bridge"),
      ui.el("pre", { class: "json-box", style: "margin:0" }, `curl -s ${base}/journal | jq .\ncurl -s ${base}/test`),
    )
  },
)
