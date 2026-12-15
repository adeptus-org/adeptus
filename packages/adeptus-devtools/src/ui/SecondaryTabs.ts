import { formatMs, parseReadableKey } from "../TraceLabels"
import { toolLabels } from "../McpTools"
import { BRIDGE_PATHS } from "../BridgeProtocol"
import { Array as Arr, Boolean as Bool, DateTime, Effect, Option, SubscriptionRef } from "effect"
import type { Inspector } from "@adeptus/core"
import type { TemplateUI } from "@adeptus/core/renderer/template"
import { Page } from "@adeptus/core/web"
import { Accordion, Tree } from "@adeptus/ui"
import { buildReproPack, decodeReproPack } from "../ReproPack"
import { drives } from "../Controls"
import { Lab, type NetworkProfile } from "../Lab"
import { DevtoolsStore } from "../Store"
import { Timeline } from "../Timeline"
import { percentage } from "../TimelineTiming"
import { htmlElement } from "./DomTargets"
import { svgIcon } from "./Icons"

const waiting = (ui: TemplateUI) => ui.el("div", { class: "empty" }, "Waiting for router snapshot…")

const cacheState = (entry: Inspector.CacheEntryInfo, elapsed: number) => {
  const liveFresh = Math.max(0, entry.freshLeftMillis - elapsed)
  return { liveFresh, isStale: entry.stale || liveFresh <= 0 }
}

/** Cache tab: retained entries powered by `@adeptus/ui` `Accordion`. */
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
  (_props: {}, { store }, ui, { snapshot, snapshotAt, now, impacted }) =>
    Option.match(Option.fromNullishOr(snapshot), {
      onNone: () => waiting(ui),
      onSome: (snapshot) => {
        const elapsed = Math.max(0, now - snapshotAt)
        const entries = snapshot.cache
        const liveEntries = entries.map((e) => {
          const { liveFresh, isStale } = cacheState(e, elapsed)
          const pct = Math.round(percentage(liveFresh, e.freshLeftMillis))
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
                on: { click: () => store.controls.command({ _tag: "RequestSnapshot" }) },
              },
              "Refresh",
            ),
          ),
          ui.when(impacted.size > 0, () =>
            ui.el(
              "div",
              { class: "impact-note" },
              `Cascade simulation: ${impacted.size} ${Bool.match(impacted.size === 1, { onTrue: () => "entry", onFalse: () => "entries" })} impacted (${Array.from(impacted).slice(0, 4).join(", ")}).`,
            ),
          ),
          ui.when(entries.length === 0, () => ui.el("div", { class: "empty" }, "No retained cache entries.")),
          ui.when(entries.length > 0, () =>
            Accordion.Root(
              ui,
              store.cacheAccordion,
              { attrs: { class: "ui-acc" } },
              ...liveEntries.map(({ entry, liveFresh, isStale, pct }) => {
                const isImpacted = impacted.has(entry.key)
                const rk = parseReadableKey(entry.key)
                return Accordion.Item(
                  ui,
                  store.cacheAccordion,
                  {
                    slotProps: { value: entry.key },
                    attrs: {
                      class: Bool.match(isImpacted, {
                        onTrue: () => "cache-card impacted",
                        onFalse: () => "cache-card",
                      }),
                    },
                  },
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
                          onFalse: () => `fresh · ${formatMs(liveFresh)}`,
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
                      ui.el("div", { class: "prop-ro" }, `builtFrom: ${entry.builtFrom.join(", ")}`),
                    ),
                    ui.when(entry.dependents.length > 0, () =>
                      ui.el("div", { class: "prop-ro" }, `dependents: ${entry.dependents.join(", ")}`),
                    ),
                    ui.el(
                      "div",
                      { class: "ev-actions", style: "margin-top:8px" },
                      ui.el(
                        "button",
                        {
                          class: "btn-ghost",
                          type: "button",
                          on: { click: () => store.controls.command({ _tag: "Invalidate", keys: [entry.key] }) },
                        },
                        "Invalidate",
                      ),
                      ui.when(drives(store.controls), () =>
                        ui.el(
                          "button",
                          {
                            class: "btn-ghost",
                            type: "button",
                            on: { click: () => store.controls.simulateInvalidate(entry.key) },
                          },
                          "Simulate cascade",
                        ),
                      ),
                    ),
                  ),
                )
              }),
            ),
          ),
        )
      },
    }),
)

const profiles: ReadonlyArray<{
  readonly id: NetworkProfile
  readonly name: string
  readonly sub: string
  readonly banner?: string
}> = [
  { id: "off", name: "Off", sub: "real network" },
  { id: "fast-3g", name: "Fast 3G", sub: "+150ms", banner: "Fast 3G is on · every loader +150ms" },
  { id: "slow-3g", name: "Slow 3G", sub: "+800ms", banner: "Slow 3G is on · every loader +800ms" },
  { id: "offline", name: "Offline", sub: "every load fails", banner: "Offline mode is on · every loader fails" },
]

/** Lab tab: Network profiles (Slow 3G 1-click), Chaos rules, held requests, and optimistic overlays. */
export const LabTab = Page.component(
  {
    uses: { store: DevtoolsStore, lab: Lab },
    follows: ({ store, lab }) => ({
      snapshot: store.snapshot,
      networkProfile: lab.networkProfile,
    }),
  },
  (_props: {}, { store, lab }, ui, { snapshot, networkProfile }) => {
    const rules = snapshot?.rules ?? []
    const held = snapshot?.held ?? []
    const optimistic = snapshot?.optimistic ?? []
    const banner = profiles.find((profile) => profile.id === networkProfile)?.banner

    return ui.el(
      "div",
      { class: "sec" },
      ui.option(Option.fromUndefinedOr(banner), (message) =>
        ui.el(
          "div",
          { class: "net-banner" },
          svgIcon(ui, "clock", 14),
          ui.el("span", { class: "net-banner-txt" }, message),
          ui.el(
            "button",
            {
              class: "btn-warn",
              type: "button",
              style: "margin-left:auto",
              on: { click: () => lab.setNetworkProfile("off") },
            },
            "Turn off",
          ),
        ),
      ),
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
                class: Bool.match(networkProfile === p.id, {
                  onTrue: () => "net-opt active",
                  onFalse: () => "net-opt",
                }),
                type: "button",
                on: { click: () => lab.setNetworkProfile(p.id) },
              },
              ui.el("span", { class: "net-opt-name" }, p.name),
              ui.el("span", { class: "net-opt-sub" }, p.sub),
            ),
          ),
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
              on: { click: () => store.controls.command({ _tag: "ClearChaosRules" }) },
            },
            "Clear all",
          ),
        ),
      ),
      ui.when(rules.length === 0, () =>
        ui.el("div", { class: "empty" }, "No active chaos rules. Arm Hold / +1.5s / Fail from Element X-Ray."),
      ),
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
                on: { click: () => store.controls.command({ _tag: "RemoveChaosRule", id: rule.id }) },
              },
              "Remove",
            ),
          ),
        ),
      ),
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
              on: { click: () => store.controls.command({ _tag: "ReleaseAllHeld" }) },
            },
            "Release all",
          ),
        ),
      ),
      ui.when(held.length === 0, () => ui.el("div", { class: "prop-ro" }, "No loaders or actions currently paused.")),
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
                on: { click: () => store.controls.command({ _tag: "ReleaseHeld", id: call.id }) },
              },
              "Release",
            ),
          ),
        ),
      ),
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
                ui.el("span", { class: "cache-key" }, parseReadableKey(opt.key).name),
                ui.el("span", { class: "tag-pill" }, `depth ${opt.depth} · epoch ${opt.epoch}`),
              ),
            ),
          ),
        ),
      ),
    )
  },
)

// Use one observation for the route tree and its preview so their freshness agrees.
const observedRoute = (
  snapshot: Inspector.RouterInspectionSnapshot,
  elapsed: number,
  route: Inspector.RouteEntryInfo,
) => {
  const level = Arr.findFirst(snapshot.levels, (level) => level.routeId === route.id)
  const cached = Option.flatMap(level, ({ key }) => Arr.findFirst(snapshot.cache, (entry) => entry.key === key))
  const active = Option.isSome(level)
  const status = Option.match(cached, {
    onNone: () =>
      Bool.match(active, {
        onTrue: () => ({ cls: "tag-pill", label: "uncached", detail: "Uncached" }),
        onFalse: () => ({ cls: "tag-pill", label: "key unknown", detail: "Unknown" }),
      }),
    onSome: (entry) => {
      const { liveFresh, isStale } = cacheState(entry, elapsed)
      return Bool.match(isStale, {
        onTrue: () => ({ cls: "tag-pill warn", label: "stale entry", detail: "Stale" }),
        onFalse: () => {
          const remaining = formatMs(liveFresh)
          return { cls: "tag-pill good", label: `fresh · ${remaining}`, detail: `Fresh for ${remaining}` }
        },
      })
    },
  })
  return { ...route, active, status }
}

/** Routes tab: mounted route tree, active levels, and SSR hydration status. */
export const RoutesTab = Page.component(
  {
    uses: { store: DevtoolsStore, timeline: Timeline },
    follows: ({ store, timeline }) => ({
      snapshot: store.snapshot,
      snapshotAt: store.snapshotAt,
      now: store.now,
      rawEvents: timeline.rawEvents,
      previewRouteId: store.previewRouteId,
    }),
  },
  (_props: {}, { store }, ui, { snapshot, snapshotAt, now, rawEvents: log, previewRouteId }) =>
    Option.match(Option.fromNullishOr(snapshot), {
      onNone: () => waiting(ui),
      onSome: (snapshot) => {
        const elapsed = Math.max(0, now - snapshotAt)
        const routes = (snapshot.routes ?? []).map((route) => observedRoute(snapshot, elapsed, route))
        const rawEvents = log.items
        const lastHydration = Arr.findLast(rawEvents, (event) => event._tag === "HydrationDecided")
        const previewRoute = routes.find((r) => r.id === previewRouteId) ?? routes.find((r) => !r.active) ?? routes[0]
        const pastLoadsFor = (routeId: string) =>
          rawEvents.filter(
            (e): e is Extract<(typeof rawEvents)[number], { readonly _tag: "LoaderEnded" }> =>
              e._tag === "LoaderEnded" && e.route === routeId && e.outcome === "success",
          )
        return ui.el(
          "div",
          { class: "sec" },
          ui.option(lastHydration, (hydration) =>
            ui.el(
              "div",
              { class: "cache-card", style: "margin-bottom:12px" },
              ui.el(
                "div",
                { class: "cache-head" },
                ui.el("span", { class: "cache-key" }, "Hydration decision"),
                Bool.match(hydration.adopted, {
                  onTrue: () =>
                    ui.el("span", { class: "tag-pill good" }, `adoption selected · ${hydration.entries} entries`),
                  onFalse: () => ui.el("span", { class: "tag-pill bad" }, hydration.reason),
                }),
              ),
            ),
          ),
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
            ),
          ),
          ui.el("div", { class: "sec-title", style: "margin:14px 0 8px" }, `Route tree (${routes.length})`),
          Tree.Root(
            ui,
            store.routeTree,
            { attrs: { class: "anc-tree", "aria-label": "Mounted route tree" } },
            ...routes.map((r) => {
              const canNavigate = !r.path.includes(":") && drives(store.controls)
              return Tree.Item(
                ui,
                store.routeTree,
                {
                  slotProps: { value: r.id },
                  attrs: {
                    class: Bool.match(previewRoute?.id === r.id, {
                      onTrue: () => "cache-card selected",
                      onFalse: () => "cache-card",
                    }),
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
                  ui.when(r.active, () => ui.el("span", { class: "tag-pill good" }, "active")),
                  ui.el("span", { class: r.status.cls }, r.status.label),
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
                            store.controls.command({ _tag: "Navigate", href: r.path })
                          },
                        },
                      },
                      "Go",
                    ),
                  ),
                ),
              )
            }),
          ),
          ui.option(Option.fromUndefinedOr(previewRoute), (r) => {
            const past = pastLoadsFor(r.id)
            const average = Arr.match(past, {
              onEmpty: () => "No samples",
              onNonEmpty: (loads) => formatMs(Math.round(loads.reduce((sum, e) => sum + e.millis, 0) / loads.length)),
            })
            const canGo = !r.path.includes(":") && drives(store.controls)
            return ui.el(
              "div",
              { class: "whatif-card" },
              ui.el(
                "div",
                { class: "whatif-head" },
                ui.el("span", { class: "whatif-title" }, `Observed for ${r.path}`),
                ui.when(past.length > 0, () => ui.el("span", { class: "prop-ro" }, `from ${past.length} past loads`)),
              ),
              ui.el(
                "div",
                { class: "whatif-rows" },
                ui.el(
                  "div",
                  { class: "whatif-row" },
                  ui.el("span", {}, "Current data key"),
                  ui.el("span", { class: "mono" }, r.status.detail),
                ),
                ui.el(
                  "div",
                  { class: "whatif-row" },
                  ui.el("span", {}, "Average successful loader time"),
                  ui.el("span", { class: "mono" }, average),
                ),
              ),
              ui.el(
                "div",
                { class: "whatif-note" },
                "A different address can use another data key. Loader times include simulated waits.",
              ),
              ui.when(canGo, () =>
                ui.el(
                  "div",
                  { class: "ev-actions", style: "margin-top:8px" },
                  ui.el(
                    "button",
                    {
                      class: "btn-primary",
                      type: "button",
                      on: { click: () => store.controls.command({ _tag: "Navigate", href: r.path }) },
                    },
                    `Go to ${r.path}`,
                  ),
                ),
              ),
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
                on: { click: () => store.controls.command({ _tag: "RequestSnapshot" }) },
              },
              "Refresh routes",
            ),
          ),
        )
      },
    }),
)

/** Agent tab: MCP server status/config (Screen 21), Repro Pack export & drop-to-replay (Screen 20), and Vite bridge curls. */
export const AgentTab = Page.component(
  {
    uses: { store: DevtoolsStore, timeline: Timeline },
    follows: ({ store, timeline }) => ({
      rawEvents: timeline.rawEvents,
      snapshot: store.snapshot,
      replayInfo: timeline.replayInfo,
    }),
  },
  (_props: {}, { store, timeline }, ui, { rawEvents, snapshot, replayInfo }) => {
    const origin = globalThis.location?.origin ?? "http://localhost:5174"
    const base = `${origin}${BRIDGE_PATHS.devtools}`
    const mcpUrl = `${origin}${BRIDGE_PATHS.mcp}`
    const mcpConfig = JSON.stringify({ mcpServers: { adeptus: { type: "http", url: mcpUrl } } }, null, 2)
    const toolTone = { read: "tag-pill", write: "tag-pill warn" }
    const loadReproText = (filename: string, text: string) =>
      Effect.matchEffect(decodeReproPack(text), {
        onFailure: () => Effect.logWarning("Invalid repro pack. The current recording was kept."),
        onSuccess: (pack) =>
          Effect.andThen(
            timeline.replaceEvents(pack.events),
            SubscriptionRef.set(timeline.replayInfo, {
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
        ui.el("span", { class: "sec-title" }, "MCP endpoint"),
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
        { class: "prop-ro" },
        `Claude Code: claude mcp add --transport http adeptus ${mcpUrl}. With multiple tabs, choose a tabId from list_tabs. Navigation tools wait for the navigation to end.`,
      ),
      ui.el(
        "div",
        { class: "mcp-tools" },
        ...toolLabels.map(({ name, mode, description }) =>
          ui.el(
            "div",
            { class: "mcp-tool-row", title: description },
            ui.el("span", { class: "mono" }, name),
            ui.el("span", { class: toolTone[mode], style: "margin-left:auto" }, mode),
          ),
        ),
      ),
      // Screen 20: Repro Pack export & Drop-to-replay
      ui.el("div", { class: "sec-title", style: "margin:14px 0 8px" }, "Repro pack (.repro.json)"),
      ui.option(Option.fromUndefinedOr(replayInfo), (replay) =>
        ui.el(
          "div",
          { class: "replay-banner" },
          ui.el("span", { class: "replay-title" }, `Replaying ${replay.filename} (${replay.count} events)`),
          ui.el(
            "button",
            {
              class: "btn-ghost",
              type: "button",
              style: "margin-left:auto",
              on: { click: () => SubscriptionRef.set(timeline.replayInfo, undefined) },
            },
            "Exit",
          ),
        ),
      ),
      ui.el(
        "div",
        { class: "repro-grid" },
        ui.el(
          "div",
          { class: "cache-card", style: "padding:10px" },
          ui.el(
            "div",
            { class: "prop-ro", style: "margin-bottom:8px" },
            `${rawEvents.size} events · ${snapshot?.rules.length ?? 0} chaos rules · sensitive fields and query values redacted automatically (tokens, keys, sessions, cookies, auth, passwords, email, and the app's own redact patterns)`,
          ),
          ui.el(
            "div",
            { class: "ev-actions" },
            ui.el(
              "button",
              {
                class: "btn-primary",
                type: "button",
                on: {
                  click: () =>
                    Effect.gen(function* () {
                      const now = yield* DateTime.now
                      const redaction = yield* SubscriptionRef.get(store.redaction)
                      const pack = buildReproPack({ events: rawEvents.items, snapshot, origin, redaction })
                      store.downloadText(
                        `adeptus-${now.epochMilliseconds}.repro.json`,
                        "application/json",
                        JSON.stringify(pack, null, 2),
                      )
                    }),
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
                    store.controls.vitestTest((code) =>
                      store.downloadText("adeptus-replay.test.ts", "text/plain", code),
                    ),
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
                htmlElement(e.currentTarget)?.classList.add("over")
              },
              dragleave: (e) => {
                htmlElement(e.currentTarget)?.classList.remove("over")
              },
              drop: (e) => {
                e.preventDefault()
                htmlElement(e.currentTarget)?.classList.remove("over")
                return Option.match(Option.fromUndefinedOr(e.dataTransfer?.files?.[0]), {
                  onNone: () => Effect.void,
                  onSome: (file) =>
                    Effect.flatMap(
                      Effect.promise(() => file.text()),
                      (text) => loadReproText(file.name, text),
                    ),
                })
              },
            },
          },
          ui.el("div", { class: "dropzone-title" }, "Drop .repro.json to replay"),
          ui.el("div", { class: "prop-ro" }, "Loads session timeline offline with zero backend calls"),
        ),
      ),
      ui.el("div", { class: "sec-title", style: "margin:14px 0 8px" }, "HTTP Dev Bridge"),
      ui.el(
        "pre",
        { class: "json-box", style: "margin:0" },
        `curl -s ${base}/tabs | jq .\ncurl -s "${base}/journal?tabId=$TAB_ID&cursor=0" | jq .\ncurl -s "${base}/test?tabId=$TAB_ID"`,
      ),
    )
  },
)
