import { Boolean as Bool, Effect, SubscriptionRef } from "effect"
import { Page } from "effect-router/web"
import { Popover, Resizable, Separator, Switch, Tabs, Toolbar } from "effect-router-ui"
import { analyzeSession } from "../Advisor"
import { DevtoolsStore } from "../Store"
import type { TabId } from "../Store"
import { CommandPalette } from "./CommandPalette"
import { RightInspectorPane } from "./ElementInspector"
import { svgIcon } from "./Icons"
import type { IconName } from "./Icons"
import { AgentTab, CacheTab, LabTab, RoutesTab } from "./SecondaryTabs"
import { ScrubberBar, TimelineView } from "./TimelineView"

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
      rawEvents: store.rawEvents,
      snapshot: store.snapshot,
      paused: store.paused,
      popoutTabs: store.popoutTabs,
      networkProfile: store.networkProfile,
      advisorOpen: store.advisorOpen,
      dismissedFindings: store.dismissedFindings,
      popoverTick: store.tabPopover.tick,
      followTick: store.followSwitch.tick,
    }),
  },
  (_props: {}, { store }, ui, { entries, rawEvents, snapshot, paused, popoutTabs, networkProfile, advisorOpen, dismissedFindings }) => {
    const findings = analyzeSession(rawEvents, snapshot).filter((f) => !dismissedFindings.has(f.id))
    const problems = findings.filter((f) => f.severity === "problem").length
    const suggestions = findings.length - problems
    const advisorCls = problems > 0 ? "adv-pill bad" : suggestions > 0 ? "adv-pill warn" : "adv-pill good"
    const advisorText = problems > 0
      ? `${problems} problem${problems > 1 ? "s" : ""}${suggestions > 0 ? ` · ${suggestions}` : ""}`
      : suggestions > 0
      ? `${suggestions} suggestion${suggestions > 1 ? "s" : ""}`
      : "All clear"
    const activeTabInfo = popoutTabs.tabs.find((t) => t.tabId === popoutTabs.selectedTabId)
    const tabTitle = activeTabInfo?.title ?? "Waiting for app tab…"
    const tabOrigin = (() => {
      if (!activeTabInfo?.origin) return ""
      try { return new URL(activeTabInfo.origin).host } catch { return activeTabInfo.origin }
    })()
    const tabCountTxt = popoutTabs.tabs.length > 0
      ? `tab ${Math.max(1, popoutTabs.tabs.findIndex((t) => t.tabId === popoutTabs.selectedTabId) + 1)} of ${popoutTabs.tabs.length}`
      : "no tabs"
    const currentHref = snapshot?.href ?? activeTabInfo?.href ?? "/"

    const exportJson = (ev: MouseEvent) => {
      const doc = (ev.currentTarget as HTMLElement).ownerDocument
      store.controls.recording((json) => {
        const blob = new Blob([json], { type: "application/json" })
        const url = URL.createObjectURL(blob)
        const a = doc.createElement("a")
        a.href = url
        a.download = `effect-router-trace-${Date.now()}.json`
        a.click()
        URL.revokeObjectURL(url)
      })
    }

    return ui.el(
      "header",
      { class: "popout-bar" },
      ui.el("span", { class: "brand-icon" }, svgIcon(ui, "routes", 14)),
      ui.el("span", { class: "brand-name" }, "Router"),
      ui.el(
        "div",
        { class: "tab-picker-wrap" },
        Popover.Trigger(
          ui,
          store.tabPopover,
          { attrs: { class: "tab-picker-btn" } },
          ui.el("span", { class: popoutTabs.connected ? "dot-live" : "dot-lost" }),
          ui.el("span", { class: "tp-title" }, tabTitle),
          ui.when(tabOrigin.length > 0, () => ui.el("span", { class: "meta-txt" }, tabOrigin)),
          ui.el("span", { class: "meta-txt" }, `· ${tabCountTxt}`),
          ui.el("span", { class: "tp-chev" }, svgIcon(ui, "chevrons", 12)),
        ),
        Popover.Content(
          ui,
          store.tabPopover,
          { attrs: { class: "tab-menu" } },
          ...popoutTabs.tabs.map((t) => {
            const isSel = t.tabId === popoutTabs.selectedTabId
            const statusText = t.focused ? "live" : "idle"
            return ui.el(
              "button",
              {
                class: isSel ? "tab-menu-item active" : "tab-menu-item",
                type: "button",
                on: {
                  click: () => {
                    store.controls.selectTab?.(t.tabId)
                    store.tabPopover.instance.api.close()
                  },
                },
              },
              ui.el("span", { class: t.focused ? "dot-live" : "dot-idle" }),
              ui.el(
                "div",
                { class: "tm-info" },
                ui.el("div", { class: "tm-title" }, t.title || t.href),
                ui.el("div", { class: "tm-href" }, t.href),
              ),
              ui.el(
                "span",
                { class: "tm-status" },
                statusText,
                ui.when(isSel, () => ui.el("span", { class: "tm-check" }, svgIcon(ui, "check", 12))),
              ),
            )
          }),
          Separator.Root(ui, store.separator, { attrs: { class: "tab-menu-sep" } }),
          ui.el(
            "div",
            { class: "tab-menu-toggle" },
            ui.el("span", { class: "tm-toggle-icon" }, svgIcon(ui, "target", 14)),
            ui.el("span", {}, "Follow the focused tab"),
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
        ui.el("span", { class: "url-icon" }, svgIcon(ui, "navigate", 13)),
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
        ui.el("span", { class: "hint" }, "↵ navigate the app"),
      ),
      ui.el(
        "button",
        {
          class: advisorOpen ? `${advisorCls} open` : advisorCls,
          type: "button",
          title: "Toggle Advisor diagnostics",
          on: { click: () => SubscriptionRef.update(store.advisorOpen, (v) => !v) },
        },
        advisorText,
      ),
      ui.when(networkProfile !== "off", () =>
        ui.el(
          "button",
          {
            class: "pill-warn net-badge",
            type: "button",
            title: "Active network profile — click to open Lab",
            on: { click: () => { store.mainTabs.instance.api.setValue("lab") } },
          },
          networkProfile === "offline" ? "OFFLINE" : "3G",
        )),
      ui.el(
        "button",
        {
          class: "icon-btn kbd-btn",
          type: "button",
          title: "Command palette (⌘K)",
          on: { click: () => SubscriptionRef.set(store.paletteOpen, true) },
        },
        "⌘K",
      ),
      ui.el(
        "button",
        {
          class: paused ? "rec-pill paused" : "rec-pill",
          type: "button",
          on: { click: () => SubscriptionRef.update(store.paused, (v) => !v) },
        },
        ui.el("span", { class: "rec-dot", "aria-hidden": "true" }),
        paused ? `Paused · ${entries.length}` : `Recording · ${entries.length}`,
      ),
      ui.el(
        "button",
        {
          class: "icon-btn",
          type: "button",
          title: "Open Chaos Lab",
          on: { click: () => { store.mainTabs.instance.api.setValue("lab") } },
        },
        svgIcon(ui, "lab", 14),
      ),
      ui.el(
        "button",
        {
          class: "icon-btn",
          type: "button",
          title: "Export trace JSON",
          on: { click: (ev) => exportJson(ev) },
        },
        svgIcon(ui, "download", 14),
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
      rawEvents: store.rawEvents,
      snapshot: store.snapshot,
      paused: store.paused,
      picking: store.picking,
      xrayActive: store.xrayActive,
      networkProfile: store.networkProfile,
      advisorOpen: store.advisorOpen,
      dismissedFindings: store.dismissedFindings,
    }),
  },
  (_props: {}, { store }, ui, { entries, rawEvents, snapshot, paused, picking, xrayActive, networkProfile, advisorOpen, dismissedFindings }) => {
    const findings = analyzeSession(rawEvents, snapshot).filter((f) => !dismissedFindings.has(f.id))
    const problems = findings.filter((f) => f.severity === "problem").length
    const suggestions = findings.length - problems
    const advisorCls = problems > 0 ? "adv-pill bad" : suggestions > 0 ? "adv-pill warn" : "adv-pill good"
    const advisorText = problems > 0
      ? `${problems} problem${problems > 1 ? "s" : ""}`
      : suggestions > 0
      ? `${suggestions} suggestion${suggestions > 1 ? "s" : ""}`
      : "All clear"
    return ui.el(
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
          class: advisorOpen ? `${advisorCls} open` : advisorCls,
          type: "button",
          title: "Toggle Advisor diagnostics",
          on: { click: () => SubscriptionRef.update(store.advisorOpen, (v) => !v) },
        },
        advisorText,
      ),
      ui.when(networkProfile !== "off", () =>
        ui.el(
          "button",
          {
            class: "pill-warn net-badge",
            type: "button",
            title: "Active network profile — click to open Lab",
            on: { click: () => { store.mainTabs.instance.api.setValue("lab") } },
          },
          networkProfile === "offline" ? "OFFLINE" : "3G",
        )),
      ui.el(
        "button",
        {
          class: "icon-btn kbd-btn",
          type: "button",
          title: "Command palette (⌘K)",
          on: { click: () => SubscriptionRef.set(store.paletteOpen, true) },
        },
        "⌘K",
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
        ui.when(store.controls.toggleXray !== undefined, () =>
          Toolbar.Button(
            ui,
            store.topToolbar,
            {
              attrs: {
                class: xrayActive ? "icon-btn on" : "icon-btn",
                title: xrayActive ? "Hide In-App X-Ray Overlay" : "Show In-App X-Ray & Redraw Heatmap",
                on: {
                  click: () =>
                    Effect.gen(function*() {
                      const next = !(yield* SubscriptionRef.get(store.xrayActive))
                      yield* SubscriptionRef.set(store.xrayActive, next)
                      store.controls.toggleXray?.(next)
                    }),
                },
              },
            },
            svgIcon(ui, "layers", 14),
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
    )
  },
)

/** Main workspace body powered by `effect-router-ui` `Tabs`. */
const WorkspaceTabs = Page.component(
  {
    uses: { store: DevtoolsStore },
    follows: ({ store }) => ({
      snapshot: store.snapshot,
      picking: store.picking,
      tabTick: store.mainTabs.tick,
    }),
  },
  (_props: {}, { store }, ui, { snapshot, picking }) => {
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
            ui.when(badge > 0, () => ui.el("span", { class: isPopout ? "rail-badge" : "cnt warn" }, String(badge))),
          )
        }),
        ui.when(isPopout && store.controls.togglePick !== undefined, () =>
          ui.fragment(
            ui.el("div", { class: "rail-sep", "aria-hidden": "true" }),
            ui.el(
              "button",
              {
                class: picking ? "rail-btn pick-on" : "rail-btn",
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
              svgIcon(ui, "target", 16),
              ui.el("span", {}, "Pick"),
            ),
          )),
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
                {
                  slotProps: { id: "split-handle" },
                  attrs: {
                    class: "ui-split-handle",
                    title: "Drag to resize inspector",
                    on: {
                      pointerdown: (e) => {
                        if (e.button !== 0) return
                        e.preventDefault()
                        const handleEl = e.currentTarget as HTMLElement
                        const splitEl = handleEl.parentElement
                        if (!splitEl) return
                        const sheet = handleEl.closest(".sheet")
                        const win = handleEl.ownerDocument.defaultView ?? window
                        const leftPanel = handleEl.previousElementSibling as HTMLElement | null
                        const rightPanel = handleEl.nextElementSibling as HTMLElement | null
                        handleEl.setAttribute("data-dragging", "")
                        sheet?.classList.add("scrubbing")
                        const onMove = (ev: PointerEvent) => {
                          const rect = splitEl.getBoundingClientRect()
                          if (rect.width <= 0) return
                          const raw = ((ev.clientX - rect.left) / rect.width) * 100
                          const leftPct = Math.min(82, Math.max(30, raw))
                          const rightPct = 100 - leftPct
                          leftPanel?.style.setProperty("--resizable-panel-size", `${leftPct}%`)
                          rightPanel?.style.setProperty("--resizable-panel-size", `${rightPct}%`)
                          store.splitPane.instance.api.setLayout([leftPct, rightPct])
                        }
                        const onUp = () => {
                          handleEl.removeAttribute("data-dragging")
                          sheet?.classList.remove("scrubbing")
                          win.removeEventListener("pointermove", onMove)
                          win.removeEventListener("pointerup", onUp)
                          win.removeEventListener("pointercancel", onUp)
                        }
                        win.addEventListener("pointermove", onMove)
                        win.addEventListener("pointerup", onUp)
                        win.addEventListener("pointercancel", onUp)
                      },
                    },
                  },
                },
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
      snapshot: store.snapshot,
      travelling: store.travelling,
      networkProfile: store.networkProfile,
      prefs: store.prefs,
    }),
  },
  (_props: {}, { store }, ui, { open, claimed, entries, snapshot, travelling, networkProfile, prefs }) => {
    const isPopout = store.mode === "popout"
    const heldCount = snapshot?.held.length ?? 0
    const failCount = entries.filter((e) => e.row.tone === "bad").length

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
          ui.el("span", { class: "launcher-label" }, "In another tab"),
          ui.when(heldCount > 0, () =>
            ui.el("span", { class: "pill-warn" }, svgIcon(ui, "pause", 10), String(heldCount))),
          ui.when(travelling !== undefined, () =>
            ui.el("span", { class: "pill-warn" }, svgIcon(ui, "history", 10), `#${travelling}`)),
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
          ui.el("span", { class: "count" }, `${entries.length}`),
          ui.when(failCount > 0, () =>
            ui.el("span", { class: "pill-bad" }, svgIcon(ui, "close", 10), String(failCount))),
          ui.when(heldCount > 0, () =>
            ui.el("span", { class: "pill-warn" }, svgIcon(ui, "pause", 10), `${heldCount} held`)),
          ui.when(networkProfile !== "off", () =>
            ui.el("span", { class: "pill-warn" }, networkProfile === "offline" ? "OFFLINE" : "3G")),
          ui.when(travelling !== undefined, () =>
            ui.el("span", { class: "pill-warn" }, svgIcon(ui, "history", 10), `#${travelling}`)),
        ),
      )
    }
    return ui.el(
      "div",
      {
        class: Bool.match(isPopout, { onTrue: () => "sheet popout open", onFalse: () => "sheet open" }),
        style: !isPopout && prefs.dockHeight ? `--dock-h:${prefs.dockHeight}px` : undefined,
      },
      ui.when(!isPopout, () =>
        ui.el("div", {
          class: "dock-resize-handle",
          role: "separator",
          "aria-orientation": "horizontal",
          "aria-label": "Resize DevTools drawer height",
          title: "Drag to resize height",
          on: {
            pointerdown: (e) => {
              if (e.button !== 0) return
              e.preventDefault()
              const handleEl = e.currentTarget as HTMLElement
              const sheet = handleEl.closest(".sheet") as HTMLElement | null
              if (!sheet) return
              const win = handleEl.ownerDocument.defaultView ?? window
              let lastH = prefs.dockHeight ?? 420
              handleEl.setAttribute("data-dragging", "")
              sheet.classList.add("scrubbing")
              const onMove = (ev: PointerEvent) => {
                const maxH = Math.round(win.innerHeight * 0.88)
                lastH = Math.min(maxH, Math.max(180, Math.round(win.innerHeight - ev.clientY)))
                sheet.style.setProperty("--dock-h", `${lastH}px`)
              }
              const onUp = () => {
                handleEl.removeAttribute("data-dragging")
                sheet.classList.remove("scrubbing")
                Effect.runSync(store.savePref({ dockHeight: lastH }))
                win.removeEventListener("pointermove", onMove)
                win.removeEventListener("pointerup", onUp)
                win.removeEventListener("pointercancel", onUp)
              }
              win.addEventListener("pointermove", onMove)
              win.addEventListener("pointerup", onUp)
              win.addEventListener("pointercancel", onUp)
            },
          },
        })),
      Bool.match(isPopout, {
        onTrue: () => PopoutTopBar(ui, {}),
        onFalse: () => DockedHeader(ui, {}),
      }),
      WorkspaceTabs(ui, {}),
      ui.when(isPopout, () => ScrubberBar(ui, {})),
      CommandPalette(ui, {}),
    )
  },
)
