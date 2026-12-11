import { Boolean as Bool, Effect, SubscriptionRef } from "effect"
import { Page } from "effect-router/web"
import { Popover, Resizable, Separator, Switch, Tabs, Toolbar } from "effect-router-ui"
import { DevtoolsStore } from "../Store"
import type { TabId } from "../Store"
import { RightInspectorPane } from "./ElementInspector"
import { svgIcon } from "./Icons"
import type { IconName } from "./Icons"
import { AgentTab, CacheTab, LabTab, RoutesTab } from "./SecondaryTabs"
import { TimelineView } from "./TimelineView"

const MAIN_TABS: ReadonlyArray<{ readonly id: TabId; readonly label: string; readonly icon: IconName }> = [
  { id: "timeline", label: "Timeline", icon: "timeline" },
  { id: "cache", label: "Cache", icon: "cache" },
  { id: "lab", label: "Lab", icon: "lab" },
  { id: "routes", label: "Routes", icon: "routes" },
  { id: "agent", label: "Agent", icon: "agent" },
]

/** Top chrome bar in Pop-out mode (tab switcher with `Switch`, URL bar, Picker, Recording, Dock back). */
const PopoutTopBar = Page.component(
  {
    uses: { store: DevtoolsStore },
    follows: ({ store }) => ({
      entries: store.entries,
      snapshot: store.snapshot,
      paused: store.paused,
      picking: store.picking,
      popoutTabs: store.popoutTabs,
      popoverTick: store.tabPopover.tick,
      followTick: store.followSwitch.tick,
    }),
  },
  (_props: {}, { store }, ui, { entries, snapshot, paused, picking, popoutTabs }) => {
    const activeTabInfo = popoutTabs.tabs.find((t) => t.tabId === popoutTabs.selectedTabId)
    const tabTitle = activeTabInfo?.title ?? "Waiting for app tab…"
    const tabCountTxt = popoutTabs.tabs.length > 0
      ? `tab ${Math.max(1, popoutTabs.tabs.findIndex((t) => t.tabId === popoutTabs.selectedTabId) + 1)} of ${popoutTabs.tabs.length}`
      : "no tabs"
    const currentHref = snapshot?.href ?? activeTabInfo?.href ?? "/"

    return ui.el(
      "header",
      { class: "popout-bar" },
      ui.el("span", { class: "brand-icon" }, svgIcon(ui, "routes", 14)),
      ui.el(
        "div",
        { class: "tab-picker-wrap" },
        Popover.Trigger(
          ui,
          store.tabPopover,
          { attrs: { class: "tab-picker-btn" } },
          ui.el("span", { class: popoutTabs.connected ? "dot-live" : "dot-lost" }),
          ui.el("span", {}, tabTitle),
          ui.el("span", { class: "meta-txt" }, tabCountTxt),
        ),
        Popover.Content(
          ui,
          store.tabPopover,
          { attrs: { class: "tab-menu" } },
          ...popoutTabs.tabs.map((t) =>
            ui.el(
              "button",
              {
                class: t.tabId === popoutTabs.selectedTabId ? "tab-menu-item active" : "tab-menu-item",
                type: "button",
                on: {
                  click: () => {
                    store.controls.selectTab?.(t.tabId)
                    store.tabPopover.instance.api.close()
                  },
                },
              },
              ui.el(
                "div",
                { class: "tm-info" },
                ui.el("div", { class: "tm-title" }, t.title || t.href),
                ui.el("div", { class: "tm-href" }, t.href),
              ),
            )),
          Separator.Root(ui, store.separator, { attrs: { class: "tab-menu-sep" } }),
          ui.el(
            "div",
            { class: "tab-menu-toggle" },
            ui.el("span", {}, "Follow focused tab"),
            Switch.Root(
              ui,
              store.followSwitch,
              { attrs: { class: "ui-switch", style: "margin-left:auto" } },
              Switch.Thumb(ui, store.followSwitch),
            ),
          ),
        ),
      ),
      Toolbar.Root(
        ui,
        store.topToolbar,
        { attrs: { class: "head-actions", "aria-label": "Navigation actions" } },
        Toolbar.Button(ui, store.topToolbar, { attrs: { class: "icon-btn", title: "Back", on: { click: () => store.controls.back?.() } } }, svgIcon(ui, "back", 14)),
        Toolbar.Button(ui, store.topToolbar, { attrs: { class: "icon-btn", title: "Forward", on: { click: () => store.controls.forward?.() } } }, svgIcon(ui, "forward", 14)),
        Toolbar.Button(ui, store.topToolbar, { attrs: { class: "icon-btn", title: "Reload", on: { click: () => store.controls.reload() } } }, svgIcon(ui, "refresh", 14)),
      ),
      ui.el(
        "div",
        { class: "url-bar" },
        ui.el("input", {
          value: currentHref,
          placeholder: "/path to navigate…",
          on: {
            keydown: (e) => {
              if (e.key !== "Enter") return
              const val = (e.currentTarget as HTMLInputElement).value.trim()
              if (val) store.controls.navigate?.(val)
            },
          },
        }),
        ui.el("span", { class: "hint" }, "↵ navigate"),
      ),
      ui.when(store.controls.togglePick !== undefined, () =>
        ui.el(
          "button",
          {
            class: picking ? "icon-btn on" : "icon-btn",
            type: "button",
            title: picking ? "Cancel element picker" : "Pick element in app tab",
            on: {
              click: () =>
                Effect.gen(function*() {
                  const next = !(yield* SubscriptionRef.get(store.picking))
                  yield* SubscriptionRef.set(store.picking, next)
                  store.controls.togglePick?.(next)
                }),
            },
          },
          svgIcon(ui, "target", 14),
        )),
      ui.el(
        "button",
        {
          class: paused ? "rec-pill paused" : "rec-pill",
          type: "button",
          on: { click: () => SubscriptionRef.update(store.paused, (v) => !v) },
        },
        paused ? `Paused · ${entries.length}` : `● Recording · ${entries.length}`,
      ),
      ui.el(
        "button",
        {
          class: "icon-btn",
          type: "button",
          title: "Dock back into app tab",
          on: { click: () => store.controls.dockBack?.() },
        },
        svgIcon(ui, "dock", 14),
      ),
    )
  },
)

/** Header bar in Docked drawer mode. */
const DockedHeader = Page.component(
  {
    uses: { store: DevtoolsStore },
    follows: ({ store }) => ({
      entries: store.entries,
      paused: store.paused,
      picking: store.picking,
    }),
  },
  (_props: {}, { store }, ui, { entries, paused, picking }) =>
    ui.el(
      "header",
      { class: "head" },
      ui.el("span", { class: "brand-icon" }, svgIcon(ui, "routes", 14)),
      ui.el(
        "div",
        { class: "title-wrap" },
        ui.el("span", { class: "title" }, "Router devtools"),
      ),
      ui.el(
        "button",
        {
          class: paused ? "rec-pill paused" : "rec-pill",
          type: "button",
          on: { click: () => SubscriptionRef.update(store.paused, (v) => !v) },
        },
        paused ? `Paused · ${entries.length}` : `● ${entries.length}`,
      ),
      Toolbar.Root(
        ui,
        store.topToolbar,
        { attrs: { class: "head-actions", "aria-label": "DevTools actions" } },
        ui.when(store.controls.togglePick !== undefined, () =>
          Toolbar.Button(
            ui,
            store.topToolbar,
            {
              attrs: {
                class: picking ? "icon-btn on" : "icon-btn",
                title: picking ? "Cancel element picker" : "Pick element on page",
                on: {
                  click: () =>
                    Effect.gen(function*() {
                      const next = !(yield* SubscriptionRef.get(store.picking))
                      yield* SubscriptionRef.set(store.picking, next)
                      store.controls.togglePick?.(next)
                    }),
                },
              },
            },
            svgIcon(ui, "target", 14),
          )),
        ui.when(store.controls.popout !== undefined, () =>
          Toolbar.Button(
            ui,
            store.topToolbar,
            {
              attrs: {
                class: "icon-btn",
                title: "Pop out to separate window",
                on: { click: () => store.controls.popout?.() },
              },
            },
            svgIcon(ui, "popout", 14),
          )),
        Toolbar.Button(
          ui,
          store.topToolbar,
          {
            attrs: {
              class: "icon-btn",
              title: "Close drawer",
              on: { click: () => SubscriptionRef.set(store.open, false) },
            },
          },
          svgIcon(ui, "close", 14),
        ),
      ),
    ),
)

/** Main workspace body powered by `effect-router-ui` `Tabs`. */
const WorkspaceTabs = Page.component(
  {
    uses: { store: DevtoolsStore },
    follows: ({ store }) => ({
      snapshot: store.snapshot,
      tabTick: store.mainTabs.tick,
    }),
  },
  (_props: {}, { store }, ui, { snapshot }) => {
    const isPopout = store.mode === "popout"
    const activeTab = (store.mainTabs.instance.api.getValue() ?? "timeline") as TabId
    const labCount = (snapshot?.rules.length ?? 0) + (snapshot?.held.length ?? 0)

    return Tabs.Root(
      ui,
      store.mainTabs,
      { attrs: { class: Bool.match(isPopout, { onTrue: () => "ui-tabs-root", onFalse: () => "ui-tabs-root docked" }) } },
      Tabs.List(
        ui,
        store.mainTabs,
        {
          attrs: {
            class: Bool.match(isPopout, { onTrue: () => "ui-tabs-list-rail", onFalse: () => "ui-tabs-list-dock" }),
            "aria-label": "DevTools sections",
          },
        },
        ...MAIN_TABS.map((t) => {
          const badge = t.id === "lab" ? labCount : 0
          return Tabs.Tab(
            ui,
            store.mainTabs,
            {
              slotProps: { value: t.id },
              attrs: {
                class: Bool.match(isPopout, {
                  onTrue: () => (activeTab === t.id ? "rail-btn on" : "rail-btn"),
                  onFalse: () => (activeTab === t.id ? "tab on" : "tab"),
                }),
              },
            },
            ui.when(isPopout, () => svgIcon(ui, t.icon, 16)),
            ui.el("span", {}, t.label),
            ui.when(badge > 0, () => ui.el("span", { class: "rail-badge" }, String(badge))),
          )
        }),
        ui.when(!isPopout, () => Tabs.Indicator(ui, store.mainTabs, { attrs: { class: "tab-ink" } })),
      ),
      Tabs.Panel(
        ui,
        store.mainTabs,
        { slotProps: { value: "timeline" }, attrs: { class: "ui-tab-panel" } },
        Bool.match(isPopout, {
          onTrue: () =>
            Resizable.Root(
              ui,
              store.splitPane,
              { attrs: { class: "ui-split" } },
              Resizable.Panel(
                ui,
                store.splitPane,
                { slotProps: { id: "timeline", defaultSize: 68, minSize: 40 }, attrs: { class: "ui-split-panel" } },
                TimelineView(ui, {}),
              ),
              Resizable.Handle(
                ui,
                store.splitPane,
                { slotProps: { id: "split-handle" }, attrs: { class: "ui-split-handle", title: "Drag to resize inspector" } },
              ),
              Resizable.Panel(
                ui,
                store.splitPane,
                { slotProps: { id: "inspector", defaultSize: 32, minSize: 22 }, attrs: { class: "ui-split-panel" } },
                RightInspectorPane(ui, {}),
              ),
            ),
          onFalse: () => TimelineView(ui, {}),
        }),
      ),
      Tabs.Panel(
        ui,
        store.mainTabs,
        { slotProps: { value: "cache" }, attrs: { class: "ui-tab-panel col", style: "overflow:auto" } },
        CacheTab(ui, {}),
      ),
      Tabs.Panel(
        ui,
        store.mainTabs,
        { slotProps: { value: "lab" }, attrs: { class: "ui-tab-panel col", style: "overflow:auto" } },
        LabTab(ui, {}),
      ),
      Tabs.Panel(
        ui,
        store.mainTabs,
        { slotProps: { value: "routes" }, attrs: { class: "ui-tab-panel col", style: "overflow:auto" } },
        RoutesTab(ui, {}),
      ),
      Tabs.Panel(
        ui,
        store.mainTabs,
        { slotProps: { value: "agent" }, attrs: { class: "ui-tab-panel col", style: "overflow:auto" } },
        AgentTab(ui, {}),
      ),
    )
  },
)

/** Root DevTools shell: launcher pill (docked closed), "In another tab" pill (claimed), or full sheet. */
export const DevtoolsShell = Page.component(
  {
    uses: { store: DevtoolsStore },
    follows: ({ store }) => ({
      open: store.open,
      claimed: store.claimed,
      entries: store.entries,
      travelling: store.travelling,
    }),
  },
  (_props: {}, { store }, ui, { open, claimed, entries, travelling }) => {
    const isPopout = store.mode === "popout"
    const frozenOverlay = () =>
      ui.when(!isPopout && travelling !== undefined && (!open || claimed), () =>
        ui.fragment(
          ui.el("div", { class: "frozen-frame", "aria-hidden": "true" }),
          ui.el(
            "div",
            { class: "frozen-banner", role: "status", "aria-live": "polite" },
            ui.el("span", { class: "frozen-icon" }, svgIcon(ui, "history", 14)),
            ui.el(
              "div",
              { class: "frozen-copy" },
              ui.el("span", { class: "frozen-title" }, `Time-travel active · Frozen at #${travelling}`),
              ui.el("span", { class: "frozen-sub" }, "Page interactions are paused by DevTools"),
            ),
            ui.el(
              "button",
              { class: "btn-warn", type: "button", on: { click: () => store.travelTo(undefined) } },
              "Back to live",
            ),
          ),
        ))

    if (!isPopout && claimed) {
      return ui.el(
        "div",
        { class: "launcher-wrap" },
        frozenOverlay(),
        ui.el(
          "button",
          {
            class: "launcher",
            type: "button",
            title: "DevTools is open in another tab — click to dock back",
            on: { click: () => store.controls.dockBack?.() },
          },
          ui.el("span", { class: "brand-badge" }, svgIcon(ui, "routes", 13)),
          "Router · in another tab",
          ui.when(travelling !== undefined, () => ui.el("span", { class: "pill-warn" }, `Frozen #${travelling}`)),
          ui.el("span", { class: "dock-btn", "aria-hidden": "true" }, svgIcon(ui, "dock", 12)),
        ),
      )
    }
    if (!isPopout && !open) {
      return ui.el(
        "div",
        { class: "launcher-wrap" },
        frozenOverlay(),
        ui.el(
          "button",
          {
            class: "launcher",
            type: "button",
            title: "Open Router DevTools",
            on: { click: () => SubscriptionRef.set(store.open, true) },
          },
          ui.el("span", { class: "brand-badge" }, svgIcon(ui, "routes", 13)),
          "Router",
          ui.el("span", { class: "count" }, `${entries.length}`),
          ui.when(travelling !== undefined, () => ui.el("span", { class: "pill-warn" }, `Frozen #${travelling}`)),
        ),
      )
    }
    return ui.el(
      "div",
      { class: Bool.match(isPopout, { onTrue: () => "sheet popout open", onFalse: () => "sheet open" }) },
      Bool.match(isPopout, {
        onTrue: () => PopoutTopBar(ui, {}),
        onFalse: () => DockedHeader(ui, {}),
      }),
      WorkspaceTabs(ui, {}),
    )
  },
)
