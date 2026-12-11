import { Context, Effect, SubscriptionRef } from "effect"
import type { Scope } from "effect"
import type { Inspector, Journal } from "effect-router"
import { Rows } from "effect-router/devtools"
import {
  Accordion,
  Popover,
  Resizable,
  ScrollArea,
  SegmentedControl,
  Separator,
  Slider,
  Switch,
  Tabs,
  Toolbar,
  Tree,
} from "effect-router-ui"
import type {
  AccordionHandle,
  PopoverHandle,
  ResizableHandle,
  ScrollAreaHandle,
  SegmentedControlHandle,
  SeparatorHandle,
  SliderHandle,
  SwitchHandle,
  TabsHandle,
  ToolbarHandle,
  TreeHandle,
} from "effect-router-ui"

export type TabId = "timeline" | "cache" | "lab" | "routes" | "agent"
export type InspectorTabId = "element" | "event"
export type TraceViewMode = "spans" | "events"
export type ScaleMode = "fit" | "shared"

export interface TimelineEntry {
  readonly seq: string
  readonly at: number
  readonly row: Rows.Row
  readonly raw: unknown
  readonly boundary: boolean
  readonly key?: string | undefined
  readonly route?: string | undefined
  readonly journalSeq?: number | undefined
  readonly causedBySeq?: number | undefined
  readonly groupHeader?: {
    readonly verb: string
    readonly href: string
    readonly by?: string | undefined
    readonly navId?: number | undefined
  } | undefined
}

export interface PopoutTabsState {
  readonly tabs: ReadonlyArray<Inspector.TabSummary>
  readonly selectedTabId: string | undefined
  readonly connected: boolean
  readonly lastSeen: number | undefined
}

export interface DevtoolsControls {
  readonly invalidate: (key: string) => void
  readonly simulateInvalidate?: ((key: string) => void) | undefined
  readonly navigate?: ((href: string) => void) | undefined
  readonly back?: (() => void) | undefined
  readonly forward?: (() => void) | undefined
  readonly reload: () => void
  readonly travel: (seq: number) => void
  readonly resume: () => void
  readonly diffAt?: ((fromSeq: number, toSeq: number) => ReadonlyArray<Inspector.StateDiffEntry>) | undefined
  readonly recording: (use: (json: string) => void) => void
  readonly vitestTest?: ((use: (code: string) => void) => void) | undefined
  readonly refreshSnapshot?: (() => void) | undefined
  readonly setChaosRule?: ((rule: Inspector.ChaosRule) => void) | undefined
  readonly removeChaosRule?: ((id: string) => void) | undefined
  readonly clearChaosRules?: (() => void) | undefined
  readonly releaseHeld?: ((id: string) => void) | undefined
  readonly releaseAllHeld?: (() => void) | undefined
  readonly popout?: (() => void) | undefined
  readonly dockBack?: (() => void) | undefined
  readonly selectTab?: ((tabId: string) => void) | undefined
  readonly setFollowFocused?: ((follow: boolean) => void) | undefined
  readonly togglePick?: ((active: boolean) => void) | undefined
  readonly setComponentProps?: ((handleId: string, props: unknown) => void) | undefined
  readonly resetComponentProps?: ((handleId: string) => void) | undefined
  readonly setComponentFollow?: ((handleId: string, name: string, value: unknown) => void) | undefined
  readonly remountRef?: ((handleId: string) => void) | undefined
  readonly overrideRegionState?: ((handleId: string, mode: "live" | "loading" | "error") => void) | undefined
  readonly setTemplateData?: ((handleId: string, data: unknown) => void) | undefined
  readonly resetTemplateData?: ((handleId: string) => void) | undefined
  readonly overrideScreenState?: ((handleId: string, mode: "live" | "loading" | "error") => void) | undefined
}

export interface DevtoolsStoreShape {
  readonly mode: "docked" | "popout"
  readonly controls: DevtoolsControls
  // Reactive state (Effect SubscriptionRefs)
  readonly open: SubscriptionRef.SubscriptionRef<boolean>
  readonly claimed: SubscriptionRef.SubscriptionRef<boolean>
  readonly entries: SubscriptionRef.SubscriptionRef<ReadonlyArray<TimelineEntry>>
  readonly rawEvents: SubscriptionRef.SubscriptionRef<ReadonlyArray<Journal.RouterEvent>>
  readonly snapshot: SubscriptionRef.SubscriptionRef<Inspector.RouterInspectionSnapshot | null>
  readonly impactedKeys: SubscriptionRef.SubscriptionRef<ReadonlySet<string>>
  readonly picked: SubscriptionRef.SubscriptionRef<Inspector.PickedElementInfo | null>
  readonly selectedAncestorId: SubscriptionRef.SubscriptionRef<string | undefined>
  readonly picking: SubscriptionRef.SubscriptionRef<boolean>
  readonly selectedEntry: SubscriptionRef.SubscriptionRef<TimelineEntry | undefined>
  readonly travelling: SubscriptionRef.SubscriptionRef<number | undefined>
  readonly paused: SubscriptionRef.SubscriptionRef<boolean>
  readonly searchQuery: SubscriptionRef.SubscriptionRef<string>
  readonly shownKinds: SubscriptionRef.SubscriptionRef<ReadonlySet<Rows.Kind>>
  readonly collapsedGroups: SubscriptionRef.SubscriptionRef<ReadonlySet<string>>
  readonly popoutTabs: SubscriptionRef.SubscriptionRef<PopoutTabsState>
  readonly followFocused: SubscriptionRef.SubscriptionRef<boolean>
  // effect-router-ui headless primitive handles (scoped to DevTools lifetime)
  readonly mainTabs: TabsHandle
  readonly inspectorTabs: TabsHandle
  readonly traceView: SegmentedControlHandle
  readonly scaleMode: SegmentedControlHandle
  readonly followSwitch: SwitchHandle
  readonly tabPopover: PopoverHandle
  readonly splitPane: ResizableHandle
  readonly topToolbar: ToolbarHandle
  readonly scrubToolbar: ToolbarHandle
  readonly scrubSlider: SliderHandle
  readonly timelineScroll: ScrollAreaHandle
  readonly inspectorScroll: ScrollAreaHandle
  readonly cacheAccordion: AccordionHandle
  readonly ancestorTree: TreeHandle
  readonly routeTree: TreeHandle
  readonly separator: SeparatorHandle
  // Imperative helpers for feeding events & actions
  readonly ingestEvent: (event: Journal.RouterEvent) => Effect.Effect<void>
  readonly replaceEvents: (events: ReadonlyArray<Journal.RouterEvent>) => Effect.Effect<void>
  readonly recordDomChange: (elements: ReadonlyArray<Element>) => Effect.Effect<void>
  readonly travelTo: (seq: number | undefined) => Effect.Effect<void>
  readonly stepTravel: (delta: number) => Effect.Effect<void>
  readonly setPicked: (info: Inspector.PickedElementInfo | null) => Effect.Effect<void>
  readonly downloadText: (filename: string, mime: string, text: string) => void
}

export const DevtoolsStore = Context.Service<DevtoolsStoreShape>("effect-router-devtools/Store")

const ALL_KINDS: ReadonlyArray<Rows.Kind> = [
  "navigation",
  "load",
  "action",
  "cache",
  "guard",
  "optimistic",
  "hydration",
  "dom",
  "scope",
]

const summaryOfElements = (elements: ReadonlyArray<Element>): string => {
  const counts = new Map<string, number>()
  for (const el of elements) {
    const tag = el.tagName.toLowerCase()
    counts.set(tag, (counts.get(tag) ?? 0) + 1)
  }
  return Array.from(counts.entries())
    .map(([tag, n]) => (n === 1 ? tag : `${tag}×${n}`))
    .join(", ")
}

export const makeStore = (options: {
  readonly document: Document
  readonly mode: "docked" | "popout"
  readonly initialOpen: boolean
  readonly size: number
  readonly controls: DevtoolsControls
}): Effect.Effect<DevtoolsStoreShape, never, Scope.Scope> =>
  Effect.gen(function*() {
    const open = yield* SubscriptionRef.make(options.mode === "popout" || options.initialOpen)
    const claimed = yield* SubscriptionRef.make(false)
    const entries = yield* SubscriptionRef.make<ReadonlyArray<TimelineEntry>>([])
    const rawEvents = yield* SubscriptionRef.make<ReadonlyArray<Journal.RouterEvent>>([])
    const snapshot = yield* SubscriptionRef.make<Inspector.RouterInspectionSnapshot | null>(null)
    const impactedKeys = yield* SubscriptionRef.make<ReadonlySet<string>>(new Set())
    const picked = yield* SubscriptionRef.make<Inspector.PickedElementInfo | null>(null)
    const selectedAncestorId = yield* SubscriptionRef.make<string | undefined>(undefined)
    const picking = yield* SubscriptionRef.make(false)
    const selectedEntry = yield* SubscriptionRef.make<TimelineEntry | undefined>(undefined)
    const travelling = yield* SubscriptionRef.make<number | undefined>(undefined)
    const paused = yield* SubscriptionRef.make(false)
    const searchQuery = yield* SubscriptionRef.make("")
    const shownKinds = yield* SubscriptionRef.make<ReadonlySet<Rows.Kind>>(new Set(ALL_KINDS))
    const collapsedGroups = yield* SubscriptionRef.make<ReadonlySet<string>>(new Set())
    const popoutTabs = yield* SubscriptionRef.make<PopoutTabsState>({
      tabs: [],
      selectedTabId: undefined,
      connected: true,
      lastSeen: undefined,
    })
    const followFocused = yield* SubscriptionRef.make(false)

    // Scoped effect-router-ui headless primitive handles
    const mainTabs = yield* Tabs.make<TabId>({
      defaultValue: "timeline",
      onValueChange: (val) => {
        if (val !== "timeline") options.controls.refreshSnapshot?.()
      },
    })
    const inspectorTabs = yield* Tabs.make<InspectorTabId>({ defaultValue: "event" })
    const traceView = yield* SegmentedControl.make<TraceViewMode>({ defaultValue: "spans" })
    const scaleMode = yield* SegmentedControl.make<ScaleMode>({ defaultValue: "fit" })
    const followSwitch = yield* Switch.make({
      defaultChecked: false,
      onCheckedChange: (checked) => {
        Effect.runSync(SubscriptionRef.set(followFocused, checked))
        options.controls.setFollowFocused?.(checked)
      },
    })
    const tabPopover = yield* Popover.make()
    const splitPane = yield* Resizable.make({ orientation: "horizontal" })
    const topToolbar = yield* Toolbar.make({ orientation: "horizontal" })
    const scrubToolbar = yield* Toolbar.make({ orientation: "horizontal" })
    const scrubSlider = yield* Slider.make({
      min: 0,
      max: 100,
      step: 1,
      defaultValue: 100,
      onValueChange: (val) => {
        const list = SubscriptionRef.getUnsafe(entries)
        const seqs = list.map((e) => e.journalSeq).filter((s): s is number => s !== undefined && s > 0)
        if (seqs.length === 0) return
        const idx = Math.min(seqs.length - 1, Math.max(0, Math.round((val / 100) * (seqs.length - 1))))
        const targetSeq = seqs[idx]
        if (idx === seqs.length - 1) {
          Effect.runSync(SubscriptionRef.set(travelling, undefined))
          options.controls.resume()
        } else if (targetSeq !== undefined) {
          Effect.runSync(SubscriptionRef.set(travelling, targetSeq))
          options.controls.travel(targetSeq)
        }
      },
    })
    const timelineScroll = yield* ScrollArea.make()
    const inspectorScroll = yield* ScrollArea.make()
    const cacheAccordion = yield* Accordion.make({ multiple: true })
    const ancestorTree = yield* Tree.make({
      mode: "single",
      onValueChange: (val) => {
        if (typeof val === "string") {
          Effect.runSync(SubscriptionRef.set(selectedAncestorId, val))
        }
      },
    })
    const routeTree = yield* Tree.make({ mode: "single" })
    const separator = yield* Separator.make({ orientation: "horizontal" })

    const navigations = new Map<number, number>()
    const actionStarts = new Map<number, number>()
    let lastAt = 0
    let lastJournalSeq = 0

    const toTimelineEntry = (event: Journal.RouterEvent): TimelineEntry => {
      lastAt = event.at
      if (event.seq > lastJournalSeq) lastJournalSeq = event.seq
      if (event._tag === "NavigationStarted") navigations.set(event.navigation, event.at)
      if (event._tag === "ActionRun" && event.status === "pending") actionStarts.set(event.run, event.at)
      const row = Rows.rowOf(event, {
        navigation: (id) => navigations.get(id),
        action: (run) => actionStarts.get(run),
      })
      const key =
        event._tag === "LoaderStarted" || event._tag === "LoaderEnded" || event._tag === "CacheHit" || event._tag === "OptimisticUpdated"
          ? event.key
          : event._tag === "KeysExpired"
          ? event.keys[0]
          : undefined
      const route =
        event._tag === "LoaderStarted" || event._tag === "LoaderEnded" || event._tag === "CacheHit" || event._tag === "GuardEvaluated" || event._tag === "ScopeChanged" || event._tag === "ActionRun"
          ? event.route
          : undefined
      const groupHeader =
        event._tag === "NavigationStarted"
          ? {
            verb: event.kind === "traverse" ? "TRAVERSE" : event.by === "initial" ? "INITIAL" : event.by === "redirect" ? "REDIRECT" : "PUSH",
            href: event.href,
            by: event.by,
            navId: event.navigation,
          }
          : event._tag === "ActionRun" && event.status === "pending"
          ? { verb: "SUBMIT", href: event.href, by: "user" }
          : undefined
      return {
        seq: String(event.seq),
        at: event.at,
        row,
        raw: event,
        boundary: groupHeader !== undefined,
        key,
        route,
        journalSeq: event.seq > 0 ? event.seq : undefined,
        groupHeader,
      }
    }

    const ingestEvent = (event: Journal.RouterEvent): Effect.Effect<void> =>
      Effect.gen(function*() {
        const isPaused = yield* SubscriptionRef.get(paused)
        if (isPaused) return
        const entry = toTimelineEntry(event)
        yield* SubscriptionRef.update(rawEvents, (prev) => {
          const next = [...prev, event]
          return next.length > options.size ? next.slice(next.length - options.size) : next
        })
        yield* SubscriptionRef.update(entries, (prev) => {
          const next = [...prev, entry]
          return next.length > options.size ? next.slice(next.length - options.size) : next
        })
      })

    const replaceEvents = (list: ReadonlyArray<Journal.RouterEvent>): Effect.Effect<void> =>
      Effect.gen(function*() {
        navigations.clear()
        actionStarts.clear()
        lastAt = 0
        lastJournalSeq = 0
        const built = list.map(toTimelineEntry)
        yield* SubscriptionRef.set(rawEvents, [...list])
        yield* SubscriptionRef.set(entries, built)
        yield* SubscriptionRef.set(selectedEntry, undefined)
      })

    const recordDomChange = (elements: ReadonlyArray<Element>): Effect.Effect<void> =>
      Effect.gen(function*() {
        const present = elements.filter((el) => el.isConnected)
        if (present.length === 0) return
        const isPaused = yield* SubscriptionRef.get(paused)
        if (isPaused) return
        const entry: TimelineEntry = {
          seq: "·",
          at: lastAt,
          row: { kind: "dom", tag: "dom", title: "dom", detail: summaryOfElements(present), tone: "neutral" },
          raw: present.map((el) => el.outerHTML.slice(0, 160)),
          boundary: false,
          causedBySeq: lastJournalSeq,
        }
        yield* SubscriptionRef.update(entries, (prev) => {
          const next = [...prev, entry]
          return next.length > options.size ? next.slice(next.length - options.size) : next
        })
      })

    const travelTo = (seq: number | undefined): Effect.Effect<void> =>
      Effect.gen(function*() {
        yield* SubscriptionRef.set(travelling, seq)
        if (seq === undefined) options.controls.resume()
        else options.controls.travel(seq)
      })

    const stepTravel = (delta: number): Effect.Effect<void> =>
      Effect.gen(function*() {
        const list = yield* SubscriptionRef.get(entries)
        const seqs = list.map((e) => e.journalSeq).filter((s): s is number => s !== undefined && s > 0)
        if (seqs.length === 0) return
        const current = yield* SubscriptionRef.get(travelling)
        const idx = current === undefined ? seqs.length - 1 : seqs.indexOf(current)
        const nextIdx = Math.max(0, Math.min(seqs.length - 1, idx + delta))
        yield* travelTo(seqs[nextIdx])
      })

    const setPicked = (info: Inspector.PickedElementInfo | null): Effect.Effect<void> =>
      Effect.gen(function*() {
        const prevSel = yield* SubscriptionRef.get(selectedAncestorId)
        yield* SubscriptionRef.set(picked, info)
        yield* SubscriptionRef.set(picking, false)
        if (info !== null) {
          const ancs = info.ancestors ?? []
          const nextSel = ancs.some((a) => a.id === prevSel) ? prevSel : ancs.at(-1)?.id
          yield* SubscriptionRef.set(selectedAncestorId, nextSel)
          mainTabs.instance.api.setValue("timeline")
          inspectorTabs.instance.api.setValue("element")
        } else {
          yield* SubscriptionRef.set(selectedAncestorId, undefined)
          inspectorTabs.instance.api.setValue("event")
        }
      })

    const downloadText = (filename: string, mime: string, text: string) => {
      const view = options.document.defaultView
      const link = options.document.createElement("a")
      link.download = filename
      link.href = `data:${mime};charset=utf-8,${encodeURIComponent(text)}`
      options.document.body.append(link)
      link.click()
      link.remove()
      void view?.navigator.clipboard?.writeText(text).catch(() => undefined)
    }

    return {
      mode: options.mode,
      controls: options.controls,
      open,
      claimed,
      entries,
      rawEvents,
      snapshot,
      impactedKeys,
      picked,
      selectedAncestorId,
      picking,
      selectedEntry,
      travelling,
      paused,
      searchQuery,
      shownKinds,
      collapsedGroups,
      popoutTabs,
      followFocused,
      mainTabs,
      inspectorTabs,
      traceView,
      scaleMode,
      followSwitch,
      tabPopover,
      splitPane,
      topToolbar,
      scrubToolbar,
      scrubSlider,
      timelineScroll,
      inspectorScroll,
      cacheAccordion,
      ancestorTree,
      routeTree,
      separator,
      ingestEvent,
      replaceEvents,
      recordDomChange,
      travelTo,
      stepTravel,
      setPicked,
      downloadText,
    }
  })
