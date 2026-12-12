import { Clock, Context, Effect, Schedule, SubscriptionRef } from "effect"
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
export type NetworkProfile = "off" | "fast-3g" | "slow-3g" | "offline"

export interface DevtoolsPrefs {
  readonly traceView?: TraceViewMode
  readonly scaleMode?: ScaleMode
  readonly dockHeight?: number
  readonly inspectorPct?: number
  readonly followFocused?: boolean
}

const PREFS_KEY = "effect-router:devtools"

const readPrefs = (doc: Document): DevtoolsPrefs => {
  try {
    const raw = doc.defaultView?.localStorage?.getItem(PREFS_KEY)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    return typeof parsed === "object" && parsed !== null ? (parsed as DevtoolsPrefs) : {}
  } catch {
    return {}
  }
}

const writePrefs = (doc: Document, next: DevtoolsPrefs) => {
  try {
    doc.defaultView?.localStorage?.setItem(PREFS_KEY, JSON.stringify(next))
  } catch {
    // ignore storage errors in private mode / sandboxed tests
  }
}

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
  readonly toggleXray?: ((active: boolean) => void) | undefined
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
  readonly snapshotAt: SubscriptionRef.SubscriptionRef<number>
  readonly now: SubscriptionRef.SubscriptionRef<number>
  readonly impactedKeys: SubscriptionRef.SubscriptionRef<ReadonlySet<string>>
  readonly picked: SubscriptionRef.SubscriptionRef<Inspector.PickedElementInfo | null>
  readonly selectedAncestorId: SubscriptionRef.SubscriptionRef<string | undefined>
  readonly picking: SubscriptionRef.SubscriptionRef<boolean>
  readonly xrayActive: SubscriptionRef.SubscriptionRef<boolean>
  readonly replayInfo: SubscriptionRef.SubscriptionRef<{ readonly filename: string; readonly createdAt: string; readonly count: number } | undefined>
  readonly selectedEntry: SubscriptionRef.SubscriptionRef<TimelineEntry | undefined>
  readonly travelling: SubscriptionRef.SubscriptionRef<number | undefined>
  readonly paused: SubscriptionRef.SubscriptionRef<boolean>
  readonly searchQuery: SubscriptionRef.SubscriptionRef<string>
  readonly shownKinds: SubscriptionRef.SubscriptionRef<ReadonlySet<Rows.Kind>>
  readonly collapsedGroups: SubscriptionRef.SubscriptionRef<ReadonlySet<string>>
  readonly popoutTabs: SubscriptionRef.SubscriptionRef<PopoutTabsState>
  readonly followFocused: SubscriptionRef.SubscriptionRef<boolean>
  readonly paletteOpen: SubscriptionRef.SubscriptionRef<boolean>
  readonly paletteQuery: SubscriptionRef.SubscriptionRef<string>
  readonly comparePair: SubscriptionRef.SubscriptionRef<readonly [string, string] | undefined>
  readonly advisorOpen: SubscriptionRef.SubscriptionRef<boolean>
  readonly dismissedFindings: SubscriptionRef.SubscriptionRef<ReadonlySet<string>>
  readonly previewRouteId: SubscriptionRef.SubscriptionRef<string | undefined>
  readonly networkProfile: SubscriptionRef.SubscriptionRef<NetworkProfile>
  readonly prefs: SubscriptionRef.SubscriptionRef<DevtoolsPrefs>
  readonly setNetworkProfile: (profile: NetworkProfile) => Effect.Effect<void>
  readonly savePref: (patch: DevtoolsPrefs) => Effect.Effect<void>
  readonly resetLayout: () => Effect.Effect<void>
  readonly toggleCompareGroup: (groupId: string) => Effect.Effect<void>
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
    const initialNow = yield* Clock.currentTimeMillis
    const snapshotAt = yield* SubscriptionRef.make<number>(initialNow)
    const now = yield* SubscriptionRef.make<number>(initialNow)
    yield* Effect.forkScoped(
      Effect.repeat(
        Effect.flatMap(Clock.currentTimeMillis, (t) => SubscriptionRef.set(now, t)),
        Schedule.spaced("1 second"),
      ),
    )
    const impactedKeys = yield* SubscriptionRef.make<ReadonlySet<string>>(new Set())
    const picked = yield* SubscriptionRef.make<Inspector.PickedElementInfo | null>(null)
    const selectedAncestorId = yield* SubscriptionRef.make<string | undefined>(undefined)
    const picking = yield* SubscriptionRef.make(false)
    const xrayActive = yield* SubscriptionRef.make(false)
    const replayInfo = yield* SubscriptionRef.make<{ readonly filename: string; readonly createdAt: string; readonly count: number } | undefined>(undefined)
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
    const initialPrefs = readPrefs(options.document)
    const prefs = yield* SubscriptionRef.make<DevtoolsPrefs>(initialPrefs)
    const followFocused = yield* SubscriptionRef.make(initialPrefs.followFocused ?? false)
    const paletteOpen = yield* SubscriptionRef.make(false)
    const paletteQuery = yield* SubscriptionRef.make("")
    const comparePair = yield* SubscriptionRef.make<readonly [string, string] | undefined>(undefined)
    const advisorOpen = yield* SubscriptionRef.make(false)
    const dismissedFindings = yield* SubscriptionRef.make<ReadonlySet<string>>(new Set())
    const previewRouteId = yield* SubscriptionRef.make<string | undefined>(undefined)
    const networkProfile = yield* SubscriptionRef.make<NetworkProfile>("off")

    const savePref = (patch: DevtoolsPrefs): Effect.Effect<void> =>
      SubscriptionRef.update(prefs, (prev) => {
        const next = { ...prev, ...patch }
        writePrefs(options.document, next)
        return next
      })

    const resetLayout = (): Effect.Effect<void> =>
      Effect.gen(function*() {
        yield* SubscriptionRef.set(prefs, {})
        writePrefs(options.document, {})
        traceView.instance.api.setValue("spans")
        scaleMode.instance.api.setValue("fit")
      })

    const setNetworkProfile = (profile: NetworkProfile): Effect.Effect<void> =>
      Effect.gen(function*() {
        yield* SubscriptionRef.set(networkProfile, profile)
        if (profile === "off") {
          options.controls.removeChaosRule?.("profile-network")
          return
        }
        if (profile === "fast-3g") {
          options.controls.setChaosRule?.({ id: "profile-network", target: "loader", match: "*", delayMillis: 150, enabled: true })
          return
        }
        if (profile === "slow-3g") {
          options.controls.setChaosRule?.({ id: "profile-network", target: "loader", match: "*", delayMillis: 800, enabled: true })
          return
        }
        options.controls.setChaosRule?.({ id: "profile-network", target: "loader", match: "*", fail: "Offline (DevTools network profile)", enabled: true })
      })

    const toggleCompareGroup = (groupId: string): Effect.Effect<void> =>
      SubscriptionRef.update(comparePair, (prev) => {
        if (!prev) return [groupId, groupId] as const
        if (prev[0] === groupId && prev[1] === groupId) return undefined
        if (prev[0] === prev[1]) return [prev[0], groupId] as const
        if (prev[0] === groupId || prev[1] === groupId) return undefined
        return [prev[1], groupId] as const
      })

    // Scoped effect-router-ui headless primitive handles
    const mainTabs = yield* Tabs.make<TabId>({
      defaultValue: "timeline",
      onValueChange: (val) => {
        if (val !== "timeline") options.controls.refreshSnapshot?.()
      },
    })
    const inspectorTabs = yield* Tabs.make<InspectorTabId>({ defaultValue: "event" })
    const traceView = yield* SegmentedControl.make<TraceViewMode>({
      defaultValue: initialPrefs.traceView ?? "spans",
      onValueChange: (v) => {
        if (v === "spans" || v === "events") Effect.runSync(savePref({ traceView: v }))
      },
    })
    const scaleMode = yield* SegmentedControl.make<ScaleMode>({
      defaultValue: initialPrefs.scaleMode ?? "fit",
      onValueChange: (v) => {
        if (v === "fit" || v === "shared") Effect.runSync(savePref({ scaleMode: v }))
      },
    })
    const followSwitch = yield* Switch.make({
      defaultChecked: initialPrefs.followFocused ?? false,
      onCheckedChange: (checked) => {
        Effect.runSync(SubscriptionRef.set(followFocused, checked))
        Effect.runSync(savePref({ followFocused: checked }))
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
        event._tag === "LoaderStarted" || event._tag === "LoaderEnded" || event._tag === "CacheHit" || event._tag === "OptimisticUpdated" || event._tag === "LateEntrySettled"
          ? event.key
          : event._tag === "KeysExpired"
          ? event.keys[0]
          : undefined
      const route =
        event._tag === "LoaderStarted" || event._tag === "LoaderEnded" || event._tag === "CacheHit" || event._tag === "GuardEvaluated" || event._tag === "ScopeChanged" || event._tag === "ActionRun" || event._tag === "ModuleLoaded"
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
        // `seq: 0` marks an event written outside the router's own numbering (e.g. the
        // web shell's `HydrationDecided`): it has no state to travel to, so it gets no number.
        seq: event.seq > 0 ? String(event.seq) : "·",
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
      snapshotAt,
      now,
      impactedKeys,
      picked,
      selectedAncestorId,
      picking,
      xrayActive,
      replayInfo,
      selectedEntry,
      travelling,
      paused,
      searchQuery,
      shownKinds,
      collapsedGroups,
      popoutTabs,
      followFocused,
      paletteOpen,
      paletteQuery,
      comparePair,
      advisorOpen,
      dismissedFindings,
      previewRouteId,
      networkProfile,
      prefs,
      setNetworkProfile,
      savePref,
      resetLayout,
      toggleCompareGroup,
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
