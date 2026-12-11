import { Boolean as Bool, Effect } from "effect"
import { Inspector } from "effect-router"
import { Page } from "effect-router/web"
import { Accordion, Tree } from "effect-router-ui"
import { DevtoolsStore } from "../Store"

/** Cache tab: retained entries powered by `effect-router-ui` `Accordion`. */
export const CacheTab = Page.component(
  {
    uses: { store: DevtoolsStore },
    follows: ({ store }) => ({
      snapshot: store.snapshot,
      impacted: store.impactedKeys,
      accTick: store.cacheAccordion.tick,
    }),
  },
  (_props: {}, { store }, ui, { snapshot, impacted }) => {
    if (!snapshot) {
      return ui.el("div", { class: "empty" }, "Waiting for router snapshot…")
    }
    const entries = snapshot.cache
    const freshCount = entries.filter((e) => !e.stale).length
    const staleCount = entries.length - freshCount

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
          ...entries.map((entry) => {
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
                      class: Bool.match(entry.stale, { onTrue: () => "tag-pill warn", onFalse: () => "tag-pill good" }),
                      style: "margin-left:auto",
                    },
                    Bool.match(entry.stale, {
                      onTrue: () => "stale",
                      onFalse: () => `fresh · ${Inspector.formatMs(entry.freshLeftMillis)}`,
                    }),
                  ),
                ),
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

/** Lab tab: Chaos rules (Hold / Delay / Fail) and Held-in-flight calls. */
export const LabTab = Page.component(
  {
    uses: { store: DevtoolsStore },
    follows: ({ store }) => ({ snapshot: store.snapshot }),
  },
  (_props: {}, { store }, ui, { snapshot }) => {
    const rules = snapshot?.rules ?? []
    const held = snapshot?.held ?? []
    const optimistic = snapshot?.optimistic ?? []

    return ui.el(
      "div",
      { class: "sec" },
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
    follows: ({ store }) => ({ snapshot: store.snapshot, rawEvents: store.rawEvents }),
  },
  (_props: {}, { store }, ui, { snapshot, rawEvents }) => {
    if (!snapshot) return ui.el("div", { class: "empty" }, "Waiting for router snapshot…")
    const hydrations = rawEvents.filter((e) => e._tag === "HydrationDecided")
    const lastHydration = hydrations.at(-1)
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
        ...(snapshot.routes ?? []).map((r) =>
          Tree.Item(
            ui,
            store.routeTree,
            { slotProps: { id: r.id, level: 1 }, attrs: { class: "cache-card", style: "margin-bottom:6px" } },
            ui.el(
              "div",
              { class: "cache-head" },
              ui.el("span", { class: "cache-key" }, r.id),
              ui.el("span", { class: "prop-ro", style: "margin-left:auto" }, r.path),
            ),
          )),
      ),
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

/** Agent tab: copyable Vite dev bridge curl endpoints & Vitest/Recording export. */
export const AgentTab = Page.component(
  {
    uses: { store: DevtoolsStore },
  },
  (_props: {}, { store }, ui) => {
    const origin = typeof location !== "undefined" ? location.origin : "http://localhost:5174"
    const base = `${origin}/__effect_router/devtools`
    const cmds: ReadonlyArray<readonly [string, string]> = [
      ["Live journal", `curl -s ${base}/journal`],
      ["Live snapshot", `curl -s ${base}/snapshot`],
      ["Generate Vitest", `curl -s ${base}/test`],
    ]
    return ui.el(
      "div",
      { class: "sec" },
      ui.el("div", { class: "sec-title", style: "margin-bottom:8px" }, "Vite Dev Bridge & Replay"),
      ui.el(
        "div",
        { class: "ev-actions", style: "margin-bottom:12px" },
        ui.el(
          "button",
          {
            class: "btn-primary",
            type: "button",
            on: {
              click: () =>
                store.controls.vitestTest?.((code) => store.downloadText("effect-router-replay.test.ts", "text/plain", code)),
            },
          },
          "Export Vitest test",
        ),
        ui.el(
          "button",
          {
            class: "btn-ghost",
            type: "button",
            on: {
              click: () =>
                store.controls.recording((json) => store.downloadText("effect-router-recording.json", "application/json", json)),
            },
          },
          "Export Recording JSON",
        ),
      ),
      ...cmds.map(([label, cmd]) =>
        ui.el(
          "div",
          { class: "cache-card" },
          ui.el(
            "div",
            { class: "cache-head" },
            ui.el("span", { class: "cache-key" }, label),
            ui.el(
              "button",
              {
                class: "btn-ghost",
                type: "button",
                style: "margin-left:auto",
                on: {
                  click: () =>
                    Effect.sync(() => {
                      void navigator.clipboard?.writeText(cmd).catch(() => undefined)
                    }),
                },
              },
              "Copy",
            ),
          ),
          ui.el("pre", { class: "json-box", style: "margin:0 10px 10px" }, cmd),
        )),
    )
  },
)
