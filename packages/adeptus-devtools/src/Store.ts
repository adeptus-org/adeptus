import { initialConnections, type ConnectionSelection } from "./ConnectionSelection"
import { Boolean as Bool, Clock, Context, Effect, Layer, Match, Schedule, SubscriptionRef } from "effect"
import { constVoid } from "effect/Function"
import type { Inspector } from "@adeptus/core"
import type * as ChannelProtocol from "./ChannelProtocol"
import { Accordion, Popover, Resizable, ScrollArea, Separator, Tabs, Toolbar, Tree } from "@adeptus/ui"
import type {
  AccordionHandle,
  PopoverHandle,
  ResizableHandle,
  ScrollAreaHandle,
  SeparatorHandle,
  TabsHandle,
  ToolbarHandle,
  TreeHandle,
} from "@adeptus/ui"
import type { DevtoolsControls } from "./Controls"
import type { InstanceSnapshot } from "./InstanceSnapshot"
import { makePalette, type PaletteStore } from "./Palette"
import { makePrefs, type PrefsStore } from "./Prefs"
import type { Redaction } from "./ReproPack"

export type { DevtoolsControls } from "./Controls"

export type { DevtoolsPrefs, ScaleMode, TraceViewMode } from "./Prefs"

export type TabId = "timeline" | "navigation" | "connections" | "cache" | "lab" | "routes" | "instances" | "agent"
export type InspectorTabId = "element" | "event"

export interface PopoutTabsState {
  readonly tabs: ReadonlyArray<ChannelProtocol.TabSummary>
  readonly selectedTabId: string | undefined
  readonly connected: boolean
  readonly lastSeen: number | undefined
}

/**
 * The panel's shell: its window, the tab it inspects and that tab's router, and the
 * layout around the views. The recording (`Timeline`), what is picked on the page
 * (`Selection`) and the lab (`Lab`) are services of their own, and preferences and
 * the command palette are their own modules.
 *
 * @since 0.1.0
 * @category DevTools
 */
export interface DevtoolsStoreShape extends PrefsStore, PaletteStore {
  readonly mode: "docked" | "popout"
  readonly controls: DevtoolsControls
  readonly open: SubscriptionRef.SubscriptionRef<boolean>
  readonly claimed: SubscriptionRef.SubscriptionRef<boolean>
  readonly snapshot: SubscriptionRef.SubscriptionRef<Inspector.RouterInspectionSnapshot | null>
  readonly instances: SubscriptionRef.SubscriptionRef<InstanceSnapshot | null>
  readonly instanceQuery: SubscriptionRef.SubscriptionRef<string>
  readonly instanceTree: TreeHandle
  readonly snapshotAt: SubscriptionRef.SubscriptionRef<number>
  readonly now: SubscriptionRef.SubscriptionRef<number>
  readonly impactedKeys: SubscriptionRef.SubscriptionRef<ReadonlySet<string>>
  readonly connections: SubscriptionRef.SubscriptionRef<ConnectionSelection>
  readonly runStatus: SubscriptionRef.SubscriptionRef<string>
  readonly popoutTabs: SubscriptionRef.SubscriptionRef<PopoutTabsState>
  readonly advisorOpen: SubscriptionRef.SubscriptionRef<boolean>
  readonly dismissedFindings: SubscriptionRef.SubscriptionRef<ReadonlySet<string>>
  readonly previewRouteId: SubscriptionRef.SubscriptionRef<string | undefined>
  /** What a saved repro pack withholds beside the built-in names. */
  readonly redaction: SubscriptionRef.SubscriptionRef<Redaction>
  /** The height the docked drawer covers at the bottom of the window, or 0 while it is closed. */
  readonly drawerInset: SubscriptionRef.SubscriptionRef<number>
  // adeptus-ui headless primitive handles (scoped to DevTools lifetime)
  readonly mainTabs: TabsHandle
  readonly inspectorTabs: TabsHandle
  readonly tabPopover: PopoverHandle
  readonly splitPane: ResizableHandle
  readonly topToolbar: ToolbarHandle
  readonly inspectorScroll: ScrollAreaHandle
  readonly cacheAccordion: AccordionHandle
  readonly routeTree: TreeHandle
  readonly separator: SeparatorHandle
  readonly downloadText: (filename: string, mime: string, text: string) => void
}

export interface StoreOptions {
  readonly document: Document
  readonly mode: "docked" | "popout"
  readonly initialOpen: boolean
  readonly controls: DevtoolsControls
  readonly redaction: Redaction
}

const make = Effect.fnUntraced(function* (options: StoreOptions) {
  const open = yield* SubscriptionRef.make(options.mode === "popout" || options.initialOpen)
  const claimed = yield* SubscriptionRef.make(false)
  const snapshot = yield* SubscriptionRef.make<Inspector.RouterInspectionSnapshot | null>(null)
  const initialNow = yield* Clock.currentTimeMillis
  const instances = yield* SubscriptionRef.make<InstanceSnapshot | null>(null)
  const instanceQuery = yield* SubscriptionRef.make("")
  const instanceTree = yield* Tree.make({ id: "devtools-instance-tree", mode: "none" })
  const snapshotAt = yield* SubscriptionRef.make<number>(initialNow)
  const now = yield* SubscriptionRef.make<number>(initialNow)
  yield* Effect.forkScoped(
    Effect.repeat(
      Effect.flatMap(Clock.currentTimeMillis, (t) => SubscriptionRef.set(now, t)),
      Schedule.spaced("1 second"),
    ),
  )
  const impactedKeys = yield* SubscriptionRef.make<ReadonlySet<string>>(new Set())
  const connections = yield* SubscriptionRef.make(initialConnections)
  const runStatus = yield* SubscriptionRef.make("Connecting…")
  const popoutTabs = yield* SubscriptionRef.make<PopoutTabsState>({
    tabs: [],
    selectedTabId: undefined,
    connected: true,
    lastSeen: undefined,
  })
  const prefs = yield* makePrefs({ document: options.document, setFollowFocused: options.controls.setFollowFocused })
  const palette = yield* makePalette
  const advisorOpen = yield* SubscriptionRef.make(false)
  const dismissedFindings = yield* SubscriptionRef.make<ReadonlySet<string>>(new Set())
  const previewRouteId = yield* SubscriptionRef.make<string | undefined>(undefined)
  const redaction = yield* SubscriptionRef.make(options.redaction)
  const drawerInset = yield* SubscriptionRef.make(0)

  // Scoped adeptus-ui headless primitive handles
  const mainTabs = yield* Tabs.make<TabId>({
    id: "devtools-main-tabs",
    defaultValue: "timeline",
    orientation: Bool.match(options.mode === "popout", {
      onTrue: (): "vertical" => "vertical",
      onFalse: (): "horizontal" => "horizontal",
    }),
    onValueChange: (val) =>
      Match.value(val).pipe(
        Match.whenOr("timeline", "navigation", "connections", constVoid),
        Match.when("instances", () => options.controls.requestInstances()),
        Match.orElse(() => options.controls.command({ _tag: "RequestSnapshot" })),
      ),
  })
  const inspectorTabs = yield* Tabs.make<InspectorTabId>({ id: "devtools-inspector-tabs", defaultValue: "event" })
  const tabPopover = yield* Popover.make({ id: "devtools-tab-popover" })
  const splitPane = yield* Resizable.make({
    id: "devtools-split-pane",
    orientation: "horizontal",
    autoSaveId: "adeptus:devtools:inspector",
  })
  const topToolbar = yield* Toolbar.make({ id: "devtools-top-toolbar", orientation: "horizontal" })
  const inspectorScroll = yield* ScrollArea.make({ id: "devtools-inspector-scroll" })
  const cacheAccordion = yield* Accordion.make({ id: "devtools-cache-accordion", multiple: true })
  const routeTree = yield* Tree.make({ id: "devtools-route-tree", mode: "single" })
  const separator = yield* Separator.make({ id: "devtools-separator", orientation: "horizontal" })

  const downloadText = (filename: string, mime: string, text: string) => {
    const link = options.document.createElement("a")
    link.download = filename
    link.href = `data:${mime};charset=utf-8,${encodeURIComponent(text)}`
    options.document.body.append(link)
    link.click()
    link.remove()
  }

  return DevtoolsStore.of({
    ...prefs,
    paletteOpen: palette.paletteOpen,
    paletteQuery: palette.paletteQuery,
    paletteDialog: palette.paletteDialog,
    get paletteCommands() {
      return palette.paletteCommands
    },
    mode: options.mode,
    controls: options.controls,
    open,
    claimed,
    snapshot,
    instances,
    instanceQuery,
    instanceTree,
    snapshotAt,
    now,
    impactedKeys,
    connections,
    runStatus,
    popoutTabs,
    advisorOpen,
    dismissedFindings,
    previewRouteId,
    redaction,
    drawerInset,
    mainTabs,
    inspectorTabs,
    tabPopover,
    splitPane,
    topToolbar,
    inspectorScroll,
    cacheAccordion,
    routeTree,
    separator,
    downloadText,
  })
})

/**
 * The panel's shell as a service: the window, the inspected tab and the layout of a
 * mounted panel. Its layer builds it once for the panel's lifetime.
 *
 * @since 0.1.0
 * @category DevTools
 */
export class DevtoolsStore extends Context.Service<DevtoolsStore, DevtoolsStoreShape>()("adeptus-devtools/Store") {
  static readonly layer = (options: StoreOptions): Layer.Layer<DevtoolsStore> =>
    Layer.effect(DevtoolsStore, make(options))
}
