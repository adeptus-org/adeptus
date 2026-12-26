import { Array as Arr, Boolean as Bool, Effect, Match, Option, String as Str, SubscriptionRef } from "effect"
import { exportJournal } from "./ExportJournal"
import { Page } from "@adeptus/core/web"
import type { Attributes, Child, RefBinding, TemplateUI } from "@adeptus/core/renderer/template"
import { Button, Dialog, Input, Popover, Resizable, Separator, Switch, Tabs, Toolbar } from "@adeptus/ui"
import { findings as advise } from "../Advisor"
import { TimelineIndex } from "../TimelineIndex"
import { Lab, type NetworkProfile } from "../Lab"
import { Overhead } from "../Overhead"
import type { OverheadReading } from "../Overhead"
import { Selection } from "../Selection"
import { DevtoolsStore } from "../Store"
import type { TabId } from "../Store"
import type { DevtoolsPrefs, PrefsStore } from "../Prefs"
import { Timeline } from "../Timeline"
import { ConnectionsView } from "./ConnectionsView"
import { InstancesTab } from "./Instances"
import { inspectionTools } from "./InspectionTools"
import { CommandPalette } from "./CommandPalette"
import { htmlElement, isInput } from "./DomTargets"
import { RightInspectorPane } from "./ElementInspector"
import { svgIcon } from "./Icons"
import type { IconName } from "./Icons"
import { AgentTab, CacheTab, LabTab, RoutesTab } from "./SecondaryTabs"
import { ScrubberBar } from "./ScrubberBar"
import { TimelineView } from "./TimelineView"

const MAIN_TABS: ReadonlyArray<{ readonly id: TabId; readonly label: string; readonly icon: IconName }> = [
  { id: "timeline", label: "Timeline", icon: "timeline" },
  { id: "navigation", label: "Navigation", icon: "navigate" },
  { id: "connections", label: "Connections", icon: "connections" },
  { id: "cache", label: "Cache", icon: "cache" },
  { id: "lab", label: "Lab", icon: "lab" },
  { id: "routes", label: "Routes", icon: "routes" },
  { id: "instances", label: "Instances", icon: "instances" },
  { id: "agent", label: "Agent", icon: "agent" },
]

const networkBadge: Record<NetworkProfile, string> = {
  off: "",
  "fast-3g": "3G",
  "slow-3g": "3G",
  offline: "OFFLINE",
}

const drawerGeometry = {}

/** Publishes how much of the window the open drawer covers, as it opens, is resized
 * and closes, so an overlay on the page can keep clear of it. */
const measureDrawer = (inset: SubscriptionRef.SubscriptionRef<number>): RefBinding<HTMLElement> => ({
  _tag: "RefBinding",
  definition: drawerGeometry,
  capture: inset,
  run: (sheet) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const view = sheet.ownerDocument.defaultView
        const measure = () => {
          const rect = sheet.getBoundingClientRect()
          const covered = rect.height > 0 ? Math.max(0, (view?.innerHeight ?? rect.bottom) - rect.top) : 0
          // A DOM callback: the edge where the measurement enters the store.
          Effect.runSync(SubscriptionRef.set(inset, covered))
        }
        const resize = Option.map(Option.fromNullOr(view), (window) => new window.ResizeObserver(measure))
        if (Option.isSome(resize)) resize.value.observe(sheet)
        sheet.addEventListener("animationend", measure)
        sheet.addEventListener("transitionend", measure)
        view?.addEventListener("resize", measure)
        measure()
        return { view, resize, measure }
      }),
      ({ view, resize, measure }) =>
        Effect.andThen(
          Effect.sync(() => {
            if (Option.isSome(resize)) resize.value.disconnect()
            sheet.removeEventListener("animationend", measure)
            sheet.removeEventListener("transitionend", measure)
            view?.removeEventListener("resize", measure)
          }),
          SubscriptionRef.set(inset, 0),
        ),
    ),
})

const findingCount = (count: number, label: string) =>
  Bool.match(count === 1, { onTrue: () => `1 ${label}`, onFalse: () => `${count} ${label}s` })

const originHost = Option.liftThrowable((origin: string) => new URL(origin).host)

const button = (
  ui: TemplateUI,
  handle: ReturnType<typeof Button.local>,
  attrs: Attributes<HTMLButtonElement>,
  ...children: Child[]
) => handle.render({}, () => Button.Root(ui, handle, { attrs }, ...children))

// Keep journal updates out of the header controls, especially a URL being edited.
const AdvisorButton = Page.component(
  {
    state: () => Button.local({ id: "devtools-advisor" }),
    uses: { store: DevtoolsStore, index: TimelineIndex, overhead: Overhead },
    follows: ({ store, index }) => ({
      recording: index.state,
      snapshot: store.snapshot,
      advisorOpen: store.advisorOpen,
      dismissedFindings: store.dismissedFindings,
    }),
  },
  (_props: {}, { store, overhead }, ui, { recording, snapshot, advisorOpen, dismissedFindings }) => {
    overhead.redrawing()
    const findings = advise(recording.evidence, snapshot).filter((f) => !dismissedFindings.has(f.id))
    const problems = findings.filter((f) => f.severity === "problem").length
    const suggestions = findings.length - problems
    const { tone, text } = Match.value({ problems, suggestions }).pipe(
      Match.when({ problems: 0, suggestions: 0 }, () => ({ tone: "good", text: "All clear" })),
      Match.when({ problems: 0 }, () => ({ tone: "warn", text: findingCount(suggestions, "suggestion") })),
      Match.orElse(() => ({
        tone: "bad",
        text: [findingCount(problems, "problem"), suggestions].filter(Boolean).join(" · "),
      })),
    )
    return button(
      ui,
      ui.state.value,
      {
        class: ["adv-pill", tone, advisorOpen && "open"].filter(Boolean).join(" "),
        title: "Toggle Advisor diagnostics",
        "aria-pressed": String(advisorOpen),
        on: {
          click: () => {
            store.mainTabs.instance.api.setValue("timeline")
            return SubscriptionRef.update(store.advisorOpen, (v) => !v)
          },
        },
      },
      text,
    )
  },
)

const PaletteTrigger = Page.component(
  {
    uses: { store: DevtoolsStore },
    follows: ({ store }) => ({ dialog: store.paletteDialog.tick }),
  },
  (_props: {}, { store }, ui) =>
    Dialog.Trigger(
      ui,
      store.paletteDialog,
      {
        attrs: {
          class: "icon-btn kbd-btn",
          title: "Command palette (⌘K)",
          "aria-label": "Open command palette",
          "aria-keyshortcuts": "Control+k Meta+k",
        },
      },
      "⌘K",
    ),
)

const RecordingButton = Page.component(
  {
    state: () => Button.local({ id: "devtools-recording" }),
    uses: { store: DevtoolsStore, timeline: Timeline, overhead: Overhead },
    follows: ({ timeline }) => ({ entries: timeline.entries, paused: timeline.paused }),
  },
  (_props: {}, { store, timeline, overhead }, ui, { entries, paused }) => {
    overhead.redrawing()
    const popout = store.mode === "popout"
    const label = Match.value({ paused, popout }).pipe(
      Match.when({ paused: true }, () => "Paused ·"),
      Match.when({ popout: true }, () => "Recording ·"),
      Match.orElse(() => "●"),
    )
    return button(
      ui,
      ui.state.value,
      {
        class: Bool.match(paused, { onTrue: () => "rec-pill paused", onFalse: () => "rec-pill" }),
        "aria-label": paused ? "Resume recording" : "Pause recording",
        on: { click: () => SubscriptionRef.update(timeline.paused, (v) => !v) },
      },
      ui.when(popout, () => ui.el("span", { class: "rec-dot", "aria-hidden": "true" })),
      `${label} ${entries.size}`,
    )
  },
)

const kilobytes = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`

const overheadTitle = (reading: OverheadReading) =>
  [
    "What DevTools itself costs this page, over the last second:",
    `${reading.eventsPerSecond} router events recorded a second`,
    `${reading.kept} events kept, about ${kilobytes(reading.keptBytes)} as JSON`,
    `${reading.batchMillis.toFixed(2)} ms to record each batch`,
    `${reading.drawMillis.toFixed(2)} ms to draw the views again after it`,
  ].join("\n")

/** The panel's own cost, read once a second: events a second, what it keeps, time per batch. */
const OverheadReadout = Page.component(
  {
    uses: { overhead: Overhead },
    follows: ({ overhead }) => ({ reading: overhead.reading }),
  },
  (_props: {}, _services, ui, { reading }) =>
    ui.el(
      "span",
      { class: "dt-overhead", role: "status", title: overheadTitle(reading) },
      `${reading.eventsPerSecond} ev/s · ${kilobytes(reading.keptBytes)} · ${reading.batchMillis.toFixed(1)} ms rec · ${reading.drawMillis.toFixed(1)} ms draw`,
    ),
)

const NetworkButton = Page.component(
  {
    state: () => Button.local({ id: "devtools-network" }),
    uses: { store: DevtoolsStore },
  },
  ({ profile }: { profile: NetworkProfile }, { store }, ui) =>
    button(
      ui,
      ui.state.value,
      {
        class: "pill-warn net-badge",
        title: "Active network profile — click to open Lab",
        on: {
          click: () => {
            store.mainTabs.instance.api.setValue("lab")
          },
        },
      },
      networkBadge[profile],
    ),
)

/** Top chrome bar in Pop-out mode (tab switcher with `Switch`, URL bar, Picker, Recording, Dock back). */
const PopoutTopBar = Page.component(
  {
    state: () => ({
      address: Input.local({ id: "devtools-address" }),
      tabs: Toolbar.local({ id: "devtools-app-tabs", orientation: "vertical" }),
      lab: Button.local({ id: "devtools-lab" }),
      download: Button.local({ id: "devtools-export" }),
      dock: Button.local({ id: "devtools-dock" }),
    }),
    uses: { store: DevtoolsStore, timeline: Timeline, lab: Lab },
    follows: ({ store, lab }) => ({
      profile: lab.networkProfile,
      snapshot: store.snapshot,
      popoutTabs: store.popoutTabs,
      toolbarTick: store.topToolbar.tick,
      popoverTick: store.tabPopover.tick,
      followTick: store.followSwitch.tick,
    }),
  },
  (_props: {}, { store, timeline }, ui, { snapshot, popoutTabs, profile }) => {
    const selected = popoutTabs.tabs.findIndex((t) => t.tabId === popoutTabs.selectedTabId)
    const activeTabInfo = popoutTabs.tabs[selected]
    const tabTitle = activeTabInfo?.title ?? "Waiting for app tab…"
    const origin = activeTabInfo?.origin ?? ""
    const tabOrigin = Option.getOrElse(originHost(origin), () => origin)
    const tabCountTxt = Arr.match(popoutTabs.tabs, {
      onEmpty: () => "no tabs",
      onNonEmpty: (tabs) => `tab ${Math.max(1, selected + 1)} of ${tabs.length}`,
    })
    const currentHref = snapshot?.href ?? activeTabInfo?.href ?? "/"
    const { address, tabs, lab, download, dock } = ui.state.value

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
          ui.el("span", {
            class: Bool.match(popoutTabs.connected, { onTrue: () => "dot-live", onFalse: () => "dot-lost" }),
          }),
          ui.el("span", { class: "tp-title" }, tabTitle),
          ui.when(tabOrigin.length > 0, () => ui.el("span", { class: "meta-txt" }, tabOrigin)),
          ui.el("span", { class: "meta-txt" }, `· ${tabCountTxt}`),
          ui.el("span", { class: "tp-chev" }, svgIcon(ui, "chevrons", 12)),
        ),
        Popover.Content(
          ui,
          store.tabPopover,
          { attrs: { class: "tab-menu" } },
          tabs.render({}, () =>
            Toolbar.Root(
              ui,
              tabs,
              { attrs: { "aria-label": "Application tabs" } },
              ...popoutTabs.tabs.map((t) => {
                const isSel = t.tabId === popoutTabs.selectedTabId
                const statusText = Bool.match(t.focused, { onTrue: () => "live", onFalse: () => "idle" })
                return Toolbar.Button(
                  ui,
                  tabs,
                  {
                    slotProps: { id: t.tabId },
                    attrs: {
                      class: Bool.match(isSel, {
                        onTrue: () => "tab-menu-item active",
                        onFalse: () => "tab-menu-item",
                      }),
                      "aria-pressed": String(isSel),
                      on: {
                        click: () => {
                          store.controls.selectTab(t.tabId)
                          store.tabPopover.instance.api.close()
                        },
                      },
                    },
                  },
                  ui.el("span", { class: `dot-${statusText}` }),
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
            ),
          ),
          Separator.Root(ui, store.separator, { attrs: { class: "tab-menu-sep" } }),
          ui.el(
            "div",
            { class: "tab-menu-toggle" },
            ui.el("span", { class: "tm-toggle-icon" }, svgIcon(ui, "target", 14)),
            ui.el("span", {}, "Follow the focused tab"),
            Switch.Root(
              ui,
              store.followSwitch,
              { attrs: { class: "ui-switch", "aria-label": "Follow the focused tab", style: "margin-left:auto" } },
              Switch.Thumb(ui, store.followSwitch),
            ),
          ),
        ),
      ),
      Toolbar.Root(
        ui,
        store.topToolbar,
        { attrs: { class: "head-actions", "aria-label": "Navigation actions" } },
        Toolbar.Button(
          ui,
          store.topToolbar,
          {
            slotProps: { id: "back" },
            attrs: { class: "icon-btn", title: "Back", on: { click: () => store.controls.command({ _tag: "Back" }) } },
          },
          svgIcon(ui, "back", 14),
        ),
        Toolbar.Button(
          ui,
          store.topToolbar,
          {
            slotProps: { id: "forward" },
            attrs: {
              class: "icon-btn",
              title: "Forward",
              on: { click: () => store.controls.command({ _tag: "Forward" }) },
            },
          },
          svgIcon(ui, "forward", 14),
        ),
        Toolbar.Button(
          ui,
          store.topToolbar,
          {
            slotProps: { id: "reload" },
            attrs: {
              class: "icon-btn",
              title: "Reload",
              on: { click: () => store.controls.command({ _tag: "Reload" }) },
            },
          },
          svgIcon(ui, "refresh", 14),
        ),
      ),
      ui.el(
        "div",
        { class: "url-bar" },
        ui.el("span", { class: "url-icon" }, svgIcon(ui, "navigate", 13)),
        address.render({}, () =>
          Input.Root(ui, address, {
            attrs: {
              value: currentHref,
              "aria-label": "Application URL",
              placeholder: "/path to navigate…",
              on: {
                keydown: (e) => {
                  const destination = Option.liftPredicate(e.currentTarget, isInput).pipe(
                    Option.filter(() => e.key === "Enter"),
                    Option.map((input) => input.value.trim()),
                    Option.filter(Str.isNonEmpty),
                  )
                  if (Option.isSome(destination)) store.controls.command({ _tag: "Navigate", href: destination.value })
                },
              },
            },
          }),
        ),
        ui.el("span", { class: "hint" }, "↵ navigate the app"),
      ),
      AdvisorButton(ui, {}),
      ui.when(profile !== "off", () => NetworkButton(ui, { profile })),
      PaletteTrigger(ui, {}),
      OverheadReadout(ui, {}),
      RecordingButton(ui, {}),
      button(
        ui,
        lab,
        {
          class: "icon-btn",
          title: "Open Chaos Lab",
          on: {
            click: () => {
              store.mainTabs.instance.api.setValue("lab")
            },
          },
        },
        svgIcon(ui, "lab", 14),
      ),
      button(
        ui,
        download,
        {
          class: "icon-btn",
          title: "Export trace JSON",
          on: { click: (ev) => exportJournal(timeline, ev.currentTarget) },
        },
        svgIcon(ui, "download", 14),
      ),
      button(
        ui,
        dock,
        {
          class: "icon-btn",
          title: "Dock back into app tab",
          on: { click: () => store.controls.dockBack() },
        },
        svgIcon(ui, "dock", 14),
      ),
    )
  },
)

/** Header bar in Docked drawer mode. */
const DockedHeader = Page.component(
  {
    uses: { store: DevtoolsStore, selection: Selection, lab: Lab },
    follows: ({ store, selection, lab }) => ({
      profile: lab.networkProfile,
      picking: selection.picking,
      xrayActive: selection.xrayActive,
      toolbarTick: store.topToolbar.tick,
    }),
  },
  (_props: {}, { store, selection }, ui, { picking, xrayActive, profile }) => {
    return ui.el(
      "header",
      { class: "head" },
      ui.el("span", { class: "brand-icon" }, svgIcon(ui, "routes", 14)),
      ui.el("div", { class: "title-wrap" }, ui.el("span", { class: "title" }, "Router devtools")),
      AdvisorButton(ui, {}),
      ui.when(profile !== "off", () => NetworkButton(ui, { profile })),
      PaletteTrigger(ui, {}),
      OverheadReadout(ui, {}),
      RecordingButton(ui, {}),
      Toolbar.Root(
        ui,
        store.topToolbar,
        { attrs: { class: "head-actions", "aria-label": "DevTools actions" } },
        inspectionTools(ui, store, selection, picking, xrayActive),
        ui.option(store.controls.popout, (popout) =>
          Toolbar.Button(
            ui,
            store.topToolbar,
            {
              slotProps: { id: "popout" },
              attrs: {
                class: "icon-btn",
                title: "Pop out to separate window",
                on: { click: popout },
              },
            },
            svgIcon(ui, "popout", 14),
          ),
        ),
        Toolbar.Button(
          ui,
          store.topToolbar,
          {
            slotProps: { id: "close" },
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

const workspaceClasses = {
  popout: { wrap: "ui-tabs-list-rail", list: "rail-tabs", tab: "rail-btn", badge: "rail-badge" },
  docked: { wrap: "dock-tabs", list: "ui-tabs-list-dock", tab: "tab", badge: "cnt warn" },
}

const WorkspaceBar = Page.component(
  {
    uses: { store: DevtoolsStore, selection: Selection },
    follows: ({ store, selection }) => ({
      mainTabTick: store.mainTabs.tick,
      snapshot: store.snapshot,
      picking: selection.picking,
      xrayActive: selection.xrayActive,
    }),
  },
  (_props: {}, { store, selection }, ui, { snapshot, picking, xrayActive }) => {
    const isPopout = store.mode === "popout"
    const activeTab = store.mainTabs.instance.api.getValue() ?? "timeline"
    const classes = workspaceClasses[store.mode]
    const labCount = (snapshot?.rules.length ?? 0) + (snapshot?.held.length ?? 0)

    return ui.el(
      "div",
      { class: classes.wrap },
      Tabs.List(
        ui,
        store.mainTabs,
        {
          attrs: {
            class: classes.list,
            "aria-label": "DevTools sections",
          },
        },
        ...MAIN_TABS.map((t) => {
          return Tabs.Tab(
            ui,
            store.mainTabs,
            {
              slotProps: { value: t.id },
              attrs: {
                class: Bool.match(activeTab === t.id, {
                  onTrue: () => `${classes.tab} on`,
                  onFalse: () => classes.tab,
                }),
              },
            },
            ui.when(isPopout, () => svgIcon(ui, t.icon, 19)),
            ui.el("span", {}, t.label),
            ui.when(t.id === "lab" && labCount > 0, () => ui.el("span", { class: classes.badge }, String(labCount))),
          )
        }),
        ui.when(!isPopout, () => Tabs.Indicator(ui, store.mainTabs, { attrs: { class: "tab-ink" } })),
      ),
      ui.when(isPopout, () => inspectionTools(ui, store, selection, picking, xrayActive)),
    )
  },
)

/** Inactive tabs keep their ARIA targets, but no content or subscriptions. */
const WorkspaceTabs = Page.component(
  {
    uses: { store: DevtoolsStore },
    follows: ({ store }) => ({ tabTick: store.mainTabs.tick }),
  },
  (_props: {}, { store }, ui) => {
    const isPopout = store.mode === "popout"
    const activeTab = store.mainTabs.instance.api.getValue() ?? "timeline"
    return Tabs.Root(
      ui,
      store.mainTabs,
      {
        attrs: { class: Bool.match(isPopout, { onTrue: () => "ui-tabs-root", onFalse: () => "ui-tabs-root docked" }) },
      },
      WorkspaceBar(ui, {}),
      ...(["timeline", "navigation"] as const).map((value) =>
        Tabs.Panel(
          ui,
          store.mainTabs,
          { slotProps: { value }, attrs: { class: "ui-tab-panel" } },
          ui.when(activeTab === value, () =>
            Bool.match(isPopout, {
              onTrue: () =>
                Resizable.Root(
                  ui,
                  store.splitPane,
                  { attrs: { class: "ui-split" } },
                  Resizable.Panel(
                    ui,
                    store.splitPane,
                    { slotProps: { id: "timeline", defaultSize: 75, minSize: 40 }, attrs: { class: "ui-split-panel" } },
                    TimelineView(ui, { navigation: value === "navigation" }),
                  ),
                  Resizable.Handle(ui, store.splitPane, {
                    slotProps: { id: "split-handle" },
                    attrs: {
                      class: "ui-split-handle",
                      title: "Drag to resize inspector",
                      "aria-label": "Resize inspector",
                    },
                  }),
                  Resizable.Panel(
                    ui,
                    store.splitPane,
                    {
                      slotProps: { id: "inspector", defaultSize: 25, minSize: 22 },
                      attrs: { class: "ui-split-panel" },
                    },
                    RightInspectorPane(ui, {}),
                  ),
                ),
              onFalse: () => TimelineView(ui, { navigation: value === "navigation" }),
            }),
          ),
        ),
      ),
      Tabs.Panel(
        ui,
        store.mainTabs,
        { slotProps: { value: "connections" }, attrs: { class: "ui-tab-panel col" } },
        ui.when(activeTab === "connections", () => ConnectionsView(ui, {})),
      ),
      Tabs.Panel(
        ui,
        store.mainTabs,
        { slotProps: { value: "cache" }, attrs: { class: "ui-tab-panel col", style: "overflow:auto" } },
        ui.when(activeTab === "cache", () => CacheTab(ui, {})),
      ),
      Tabs.Panel(
        ui,
        store.mainTabs,
        { slotProps: { value: "lab" }, attrs: { class: "ui-tab-panel col", style: "overflow:auto" } },
        ui.when(activeTab === "lab", () => LabTab(ui, {})),
      ),
      Tabs.Panel(
        ui,
        store.mainTabs,
        { slotProps: { value: "routes" }, attrs: { class: "ui-tab-panel col", style: "overflow:auto" } },
        ui.when(activeTab === "routes", () => RoutesTab(ui, {})),
      ),
      Tabs.Panel(
        ui,
        store.mainTabs,
        { slotProps: { value: "instances" }, attrs: { class: "ui-tab-panel col", style: "overflow:auto" } },
        ui.when(activeTab === "instances", () => InstancesTab(ui, {})),
      ),
      Tabs.Panel(
        ui,
        store.mainTabs,
        { slotProps: { value: "agent" }, attrs: { class: "ui-tab-panel col", style: "overflow:auto" } },
        ui.when(activeTab === "agent", () => AgentTab(ui, {})),
      ),
    )
  },
)

const moveLauncher = Page.ref<HTMLButtonElement, PrefsStore["savePref"]>()((button, save, _, signal) =>
  Effect.sync(() => {
    const view = button.ownerDocument.defaultView
    if (!view) return
    let start: PointerEvent | undefined
    let dragged = false
    button.addEventListener(
      "pointerdown",
      (event) => {
        if (!event.isPrimary || event.button !== 0) return
        dragged = false
        start = event
        button.setPointerCapture(event.pointerId)
      },
      { signal },
    )
    button.addEventListener(
      "pointermove",
      (event) => {
        if (!start || event.pointerId !== start.pointerId) return
        const x = event.clientX - start.clientX
        const y = event.clientY - start.clientY
        if (!dragged && Math.hypot(x, y) < 5) return
        dragged = true
        button.style.translate = `${x}px ${y}px`
      },
      { signal },
    )
    const reset = () => {
      start = undefined
      button.style.removeProperty("translate")
    }
    button.addEventListener("lostpointercapture", reset, { signal })
    button.addEventListener(
      "pointerup",
      (event) => {
        if (event.pointerId !== start?.pointerId) return
        reset()
        if (!dragged) return
        const vertical = event.clientY < view.innerHeight / 2 ? "top" : "bottom"
        const horizontal = event.clientX < view.innerWidth / 2 ? "left" : "right"
        Effect.runSync(save({ launcherCorner: `${vertical}-${horizontal}` }))
      },
      { signal },
    )
    // Pointer capture also sends the click after a drop to this button.
    button.addEventListener(
      "click",
      (event) => {
        if (dragged && event.detail > 0) event.stopImmediatePropagation()
      },
      { capture: true, signal },
    )
  }),
)

const Launcher = Page.component(
  {
    state: () => ({
      launcher: Button.local({ id: "devtools-launcher" }),
      live: Button.local({ id: "devtools-back-to-live" }),
    }),
    uses: { store: DevtoolsStore, timeline: Timeline, index: TimelineIndex, lab: Lab, overhead: Overhead },
    follows: ({ store, timeline, index, lab }) => ({
      recording: index.state,
      snapshot: store.snapshot,
      travelling: timeline.travelling,
      networkProfile: lab.networkProfile,
    }),
  },
  (
    { claimed, corner }: { claimed: boolean; corner: NonNullable<DevtoolsPrefs["launcherCorner"]> },
    { store, timeline, overhead },
    ui,
    { recording, snapshot, travelling, networkProfile },
  ) => {
    overhead.redrawing()
    const heldCount = snapshot?.held.length ?? 0
    const failCount = recording.failures

    const frozenOverlay = () =>
      ui.when(travelling !== undefined, () =>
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
            button(
              ui,
              ui.state.value.live,
              { class: "btn-warn", on: { click: () => timeline.travelTo(undefined) } },
              "Back to live",
            ),
          ),
        ),
      )

    const kept = `${recording.rows.size}${recording.trimmed ? "+" : ""}`
    const action = Bool.match(claimed, {
      onTrue: () => ({
        name: "DevTools is open in another tab — click to dock back",
        counts: "",
        click: () => store.controls.dockBack(),
        label: () => ui.el("span", { class: "launcher-label" }, "In another tab"),
        held: String(heldCount),
      }),
      onFalse: () => ({
        name: "Open Router DevTools",
        counts: recording.trimmed
          ? ` · ${kept} events and page changes recorded, the latest ${recording.rows.size} kept`
          : ` · ${kept} events and page changes recorded`,
        click: () => SubscriptionRef.set(store.open, true),
        label: () => ui.el("span", { class: "count" }, kept),
        held: `${heldCount} held`,
      }),
    })
    return ui.el(
      "div",
      { class: "launcher-wrap" },
      frozenOverlay(),
      button(
        ui,
        ui.state.value.launcher,
        {
          class: "launcher",
          title: action.name + action.counts,
          "aria-label": action.name,
          "aria-description": "Drag or use the arrow keys to move to another corner.",
          "data-corner": corner,
          ref: moveLauncher(store.savePref),
          on: {
            click: action.click,
            keydown: (event) => {
              if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
              const vertical = corner.startsWith("top") ? "top" : "bottom"
              const horizontal = corner.endsWith("left") ? "left" : "right"
              const launcherCorner = Match.value(event.key).pipe(
                Match.when("ArrowUp", () => `top-${horizontal}` as const),
                Match.when("ArrowDown", () => `bottom-${horizontal}` as const),
                Match.when("ArrowLeft", () => `${vertical}-left` as const),
                Match.when("ArrowRight", () => `${vertical}-right` as const),
                Match.orElse(() => undefined),
              )
              if (!launcherCorner) return
              event.preventDefault()
              return store.savePref({ launcherCorner })
            },
          },
        },
        ui.el("span", { class: "brand-badge" }, svgIcon(ui, "routes", 13)),
        action.label(),
        ui.when(!claimed && failCount > 0, () =>
          ui.el("span", { class: "pill-bad" }, svgIcon(ui, "close", 10), String(failCount)),
        ),
        ui.when(heldCount > 0, () => ui.el("span", { class: "pill-warn" }, svgIcon(ui, "pause", 10), action.held)),
        ui.when(!claimed && networkProfile !== "off", () =>
          ui.el("span", { class: "pill-warn" }, networkBadge[networkProfile]),
        ),
        ui.when(travelling !== undefined, () =>
          ui.el("span", { class: "pill-warn" }, svgIcon(ui, "history", 10), `#${travelling}`),
        ),
        ui.when(claimed, () => ui.el("span", { class: "dock-btn", "aria-hidden": "true" }, svgIcon(ui, "dock", 12))),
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
      prefs: store.prefs,
    }),
  },
  (_props: {}, { store }, ui, { open, claimed, prefs }) => {
    const isPopout = store.mode === "popout"
    const sheetView = () =>
      ui.el(
        "div",
        {
          class: Bool.match(isPopout, { onTrue: () => "sheet popout open", onFalse: () => "sheet open" }),
          ref: isPopout ? undefined : measureDrawer(store.drawerInset),
          style: Option.fromUndefinedOr(prefs.dockHeight).pipe(
            Option.filter((height) => !isPopout && height !== 0),
            Option.map((height) => `--dock-h:${height}px`),
            Option.getOrUndefined,
          ),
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
                const target = Option.gen(function* () {
                  yield* Option.liftPredicate(e.button, (button) => button === 0)
                  e.preventDefault()
                  const handleEl = yield* Option.fromUndefinedOr(htmlElement(e.currentTarget))
                  const sheet = yield* Option.fromUndefinedOr(htmlElement(handleEl.closest(".sheet")))
                  return { handleEl, sheet }
                })
                if (Option.isSome(target)) {
                  const { handleEl, sheet } = target.value
                  const win = handleEl.ownerDocument.defaultView ?? window
                  let lastH = Math.round(sheet.getBoundingClientRect().height)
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
                }
              },
            },
          }),
        ),
        Bool.match(isPopout, {
          onTrue: () => PopoutTopBar(ui, {}),
          onFalse: () => DockedHeader(ui, {}),
        }),
        WorkspaceTabs(ui, {}),
        ui.when(isPopout, () => ScrubberBar(ui, {})),
        CommandPalette(ui, {}),
      )
    return Bool.match(!isPopout && (claimed || !open), {
      onTrue: () => ui.el("div", {}, Launcher(ui, { claimed, corner: prefs.launcherCorner ?? "bottom-right" })),
      onFalse: sheetView,
    })
  },
)
