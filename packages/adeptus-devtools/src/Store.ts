import { initialConnections, type ConnectionSelection } from "./ConnectionSelection"
import { accepts, initialPolicy, type Policy } from "./RecordingPolicy"
import { withoutActionFields } from "./Metadata"
import { Array as Arr, Boolean as Bool, Clock, Context, Effect, Match, Option, Schedule, Schema, ScopedRef, String as Str, SubscriptionRef } from "effect"
import { makeAncestorSelection } from "./AncestorSelection"
import { constUndefined, constVoid } from "effect/Function"
import type { Scope } from "effect"
import type { Inspector, Journal } from "@adeptus/core"
import type * as ChannelProtocol from "./ChannelProtocol"
import * as Rows from "./Rows"
import {
  Accordion,
  Command,
  Dialog,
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
} from "@adeptus/ui"
import type {
  AccordionHandle,
  CommandHandle,
  DialogHandle,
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
} from "@adeptus/ui"
import type { InstanceSnapshot } from "./InstanceSnapshot"
import type { Redaction } from "./ReproPack"
import { makeRenderStateControls } from "./RenderStateControls"

export type TabId = "timeline" | "navigation" | "connections" | "cache" | "lab" | "routes" | "instances" | "agent"
export type InspectorTabId = "element" | "event"
export type NetworkProfile = "off" | "fast-3g" | "slow-3g" | "offline"

const TraceView = Schema.Literals(["spans", "events"])
const Scale = Schema.Literals(["fit", "shared"])
const DevtoolsPrefs = Schema.Struct({
  traceView: Schema.optionalKey(TraceView),
  scaleMode: Schema.optionalKey(Scale),
  dockHeight: Schema.optionalKey(Schema.Finite),
  inspectorPct: Schema.optionalKey(Schema.Finite),
  followFocused: Schema.optionalKey(Schema.Boolean),
})
export type DevtoolsPrefs = typeof DevtoolsPrefs.Type
export type TraceViewMode = NonNullable<DevtoolsPrefs["traceView"]>
export type ScaleMode = NonNullable<DevtoolsPrefs["scaleMode"]>

const PREFS_KEY = "adeptus:devtools"
const decodePrefs = Schema.decodeUnknownOption(Schema.fromJsonString(DevtoolsPrefs))
const traceViewOf = Schema.decodeUnknownOption(TraceView)
const scaleOf = Schema.decodeUnknownOption(Scale)

// Storage may be unavailable in private windows and sandboxed documents.
const storedPrefs = Option.liftThrowable((doc: Document) => doc.defaultView?.localStorage?.getItem(PREFS_KEY))
const readPrefs = (doc: Document): DevtoolsPrefs =>
  Option.getOrElse(Option.flatMap(storedPrefs(doc), decodePrefs), () => ({}))
const writePrefs = Option.liftThrowable((doc: Document, next: DevtoolsPrefs) =>
  doc.defaultView?.localStorage?.setItem(PREFS_KEY, JSON.stringify(next)))

const networkRules: Record<Exclude<NetworkProfile, "off">, Pick<Inspector.ChaosRule, "delayMillis" | "fail">> = {
  "fast-3g": { delayMillis: 150 },
  "slow-3g": { delayMillis: 800 },
  offline: { fail: "Offline (DevTools network profile)" },
}

export interface TimelineEntry {
  /** Stable across retention shifts, even for transport samples sharing seq and at. */
  readonly captureId?: number | undefined
  readonly seq: string
  readonly at: number
  readonly row: Rows.Row
  readonly raw: Journal.RouterEvent | ReadonlyArray<string>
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
  readonly tabs: ReadonlyArray<ChannelProtocol.TabSummary>
  readonly selectedTabId: string | undefined
  readonly connected: boolean
  readonly lastSeen: number | undefined
}

export interface DevtoolsControls {
  readonly runId?: string
  readonly invalidate: (key: string) => void
  readonly simulateInvalidate?: ((key: string) => void) | undefined
  readonly navigate?: ((href: string) => void) | undefined
  readonly back?: (() => void) | undefined
  readonly forward?: (() => void) | undefined
  readonly reload: () => void
  readonly travel: (seq: number) => void
  readonly resume: () => void
  readonly diffAt?: ((fromSeq: number, toSeq: number) => ReadonlyArray<Inspector.StateDiffEntry>) | undefined
  /** Optional custom serialization for the panel recording. */
  readonly recording?: (use: (json: string) => void, events: ReadonlyArray<Journal.RouterEvent>) => void
  readonly vitestTest?: ((use: (code: string) => void) => void) | undefined
  readonly requestInstances?: () => void
  readonly revealInstance?: (handleId: string) => void
  readonly highlightAncestor?: (request: ChannelProtocol.HighlightRequest) => void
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
  readonly instances: SubscriptionRef.SubscriptionRef<InstanceSnapshot | null>
  readonly instanceQuery: SubscriptionRef.SubscriptionRef<string>
  readonly instanceTree: TreeHandle
  readonly snapshotAt: SubscriptionRef.SubscriptionRef<number>
  readonly now: SubscriptionRef.SubscriptionRef<number>
  readonly impactedKeys: SubscriptionRef.SubscriptionRef<ReadonlySet<string>>
  readonly picked: SubscriptionRef.SubscriptionRef<ChannelProtocol.PickedElementInfo | null>
  readonly selectedAncestorId: SubscriptionRef.SubscriptionRef<string | undefined>
  readonly previewAncestorId: SubscriptionRef.SubscriptionRef<string | null>
  readonly highlightEnabled: SubscriptionRef.SubscriptionRef<boolean>
  readonly highlightStatus: SubscriptionRef.SubscriptionRef<ChannelProtocol.HighlightStatus>
  readonly hasActiveHighlight: () => boolean
  readonly setHighlightStatus: (id: string, status: ChannelProtocol.HighlightStatus) => Effect.Effect<void>
  readonly previewAncestor: (id: string | null) => Effect.Effect<void>
  readonly setHighlightEnabled: (enabled: boolean) => Effect.Effect<void>
  readonly scrollToAncestor: Effect.Effect<void>
  readonly picking: SubscriptionRef.SubscriptionRef<boolean>
  readonly xrayActive: SubscriptionRef.SubscriptionRef<boolean>
  readonly replayInfo: SubscriptionRef.SubscriptionRef<{ readonly filename: string; readonly createdAt: string; readonly count: number } | undefined>
  readonly connections: SubscriptionRef.SubscriptionRef<ConnectionSelection>
  readonly navigationEntry: SubscriptionRef.SubscriptionRef<TimelineEntry | undefined>
  readonly selectedEntry: SubscriptionRef.SubscriptionRef<TimelineEntry | undefined>
  /** Counts state diffs that arrived from a tab: the event view reads them again on each. */
  readonly diffRevision: SubscriptionRef.SubscriptionRef<number>
  readonly travelling: SubscriptionRef.SubscriptionRef<number | undefined>
  readonly runStatus: SubscriptionRef.SubscriptionRef<string>
  readonly policy: SubscriptionRef.SubscriptionRef<Policy>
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
  /** What a saved repro pack withholds beside the built-in names. */
  readonly redaction: SubscriptionRef.SubscriptionRef<Redaction>
  /** The height the docked drawer covers at the bottom of the window, or 0 while it is closed. */
  readonly drawerInset: SubscriptionRef.SubscriptionRef<number>
  readonly setNetworkProfile: (profile: NetworkProfile) => Effect.Effect<void>
  readonly savePref: (patch: DevtoolsPrefs) => Effect.Effect<void>
  readonly resetLayout: () => Effect.Effect<void>
  readonly toggleCompareGroup: (groupId: string) => Effect.Effect<void>
  // adeptus-ui headless primitive handles (scoped to DevTools lifetime)
  readonly mainTabs: TabsHandle
  readonly inspectorTabs: TabsHandle
  readonly paletteDialog: DialogHandle
  readonly paletteCommands: CommandHandle
  readonly renderStateControls: ReadonlyMap<string, SegmentedControlHandle>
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
  readonly ingestEvents: (events: ReadonlyArray<Journal.RouterEvent>) => Effect.Effect<void>
  readonly replaceEvents: (events: ReadonlyArray<Journal.RouterEvent>) => Effect.Effect<void>
  readonly recordDomChange: (elements: ReadonlyArray<Element>) => Effect.Effect<void>
  readonly travelTo: (seq: number | undefined) => Effect.Effect<void>
  readonly stepTravel: (delta: number) => Effect.Effect<void>
  readonly setPicked: (info: ChannelProtocol.PickedElementInfo | null) => Effect.Effect<void>
  readonly downloadText: (filename: string, mime: string, text: string) => void
}

export const DevtoolsStore = Context.Service<DevtoolsStoreShape>("adeptus-devtools/Store")

const summaryOfElements = (elements: ReadonlyArray<Element>): string => {
  const counts = new Map<string, number>()
  for (const el of elements) {
    const tag = el.tagName.toLowerCase()
    counts.set(tag, (counts.get(tag) ?? 0) + 1)
  }
  return Array.from(counts.entries())
    .map(([tag, n]) => Bool.match(n === 1, { onTrue: () => tag, onFalse: () => `${tag}×${n}` }))
    .join(", ")
}

const selectorPart = (prefix: string, value: string) =>
  Bool.match(Str.isNonEmpty(value), { onTrue: () => prefix + value, onFalse: () => "" })

const elementPreview = (el: Element): string => {
  const id = selectorPart("#", el.id?.slice(0, 80) ?? "")
  const classes = selectorPart(".", (el.getAttribute("class") ?? "").slice(0, 80).trim().replace(/\s+/g, "."))
  return `${el.localName}${id}${classes}`.slice(0, 160)
}

const sequences = (list: ReadonlyArray<TimelineEntry>) =>
  list.map(e => e.journalSeq).filter((seq): seq is number => seq !== undefined && seq > 0)

const keyOfEvent = Match.type<Journal.RouterEvent>().pipe(
  Match.tag("LoaderStarted", "LoaderEnded", "CacheHit", "OptimisticUpdated", "LateEntrySettled", event => event.key),
  Match.tag("KeysExpired", event => event.keys[0]),
  Match.orElse(constUndefined),
)

export const makeStore = (options: {
  readonly document: Document
  readonly mode: "docked" | "popout"
  readonly initialOpen: boolean
  readonly size: number
  readonly controls: DevtoolsControls
  readonly redaction: Redaction
}): Effect.Effect<DevtoolsStoreShape, never, Scope.Scope> =>
  Effect.gen(function*() {
    const open = yield* SubscriptionRef.make(options.mode === "popout" || options.initialOpen)
    const claimed = yield* SubscriptionRef.make(false)
    const entries = yield* SubscriptionRef.make<ReadonlyArray<TimelineEntry>>([])
    const rawEvents = yield* SubscriptionRef.make<ReadonlyArray<Journal.RouterEvent>>([])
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
    const picked = yield* SubscriptionRef.make<ChannelProtocol.PickedElementInfo | null>(null)
    const picking = yield* SubscriptionRef.make(false)
    const xrayActive = yield* SubscriptionRef.make(false)
    const replayInfo = yield* SubscriptionRef.make<{ readonly filename: string; readonly createdAt: string; readonly count: number } | undefined>(undefined)
    const connections = yield* SubscriptionRef.make(initialConnections)
    const navigationEntry = yield* SubscriptionRef.make<TimelineEntry | undefined>(undefined)
    const selectedEntry = yield* SubscriptionRef.make<TimelineEntry | undefined>(undefined)
    const diffRevision = yield* SubscriptionRef.make(0)
    const travelling = yield* SubscriptionRef.make<number | undefined>(undefined)
    const runStatus = yield* SubscriptionRef.make("Connecting…")
    const policy = yield* SubscriptionRef.make(initialPolicy)
    const paused = yield* SubscriptionRef.make(false)
    const searchQuery = yield* SubscriptionRef.make("")
    const shownKinds = yield* SubscriptionRef.make<ReadonlySet<Rows.Kind>>(new Set(Rows.Kind.literals))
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
    const redaction = yield* SubscriptionRef.make(options.redaction)
    const drawerInset = yield* SubscriptionRef.make(0)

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

    const setNetworkProfile = Effect.fnUntraced(function*(profile: NetworkProfile) {
      yield* SubscriptionRef.set(networkProfile, profile)
      Match.value(profile).pipe(
        Match.when("off", () => options.controls.removeChaosRule?.("profile-network")),
        Match.orElse(active => options.controls.setChaosRule?.({
          id: "profile-network", target: "loader", match: "*", enabled: true, ...networkRules[active],
        })),
      )
    })

    const toggleCompareGroup = (groupId: string): Effect.Effect<void> =>
      SubscriptionRef.update(comparePair, prev => Bool.match(prev?.includes(groupId) ?? false, {
        onTrue: constUndefined,
        onFalse: (): readonly [string, string] => [prev?.[1] ?? groupId, groupId],
      }))

    const travelTo = Effect.fnUntraced(function*(seq: number | undefined) {
      yield* SubscriptionRef.update(connections, current =>
        Bool.match(current.commit !== undefined, { onTrue: () => initialConnections, onFalse: () => current }))
      yield* SubscriptionRef.set(travelling, seq)
      Option.match(Option.fromUndefinedOr(seq), {
        onNone: () => options.controls.resume(),
        onSome: target => options.controls.travel(target),
      })
    })

    // Scoped adeptus-ui headless primitive handles
    const mainTabs = yield* Tabs.make<TabId>({ id: "devtools-main-tabs",
      defaultValue: "timeline",
      orientation: Bool.match(options.mode === "popout", {
        onTrue: (): "vertical" => "vertical",
        onFalse: (): "horizontal" => "horizontal",
      }),
      onValueChange: val => Match.value(val).pipe(
        Match.whenOr("timeline", "navigation", "connections", constVoid),
        Match.when("instances", () => options.controls.requestInstances?.()),
        Match.orElse(() => options.controls.refreshSnapshot?.()),
      ),
    })
    const inspectorTabs = yield* Tabs.make<InspectorTabId>({ id: "devtools-inspector-tabs", defaultValue: "event" })
    const makeCommands = Command.make({ id: "devtools-make-commands",
      filter: "contains",
      onQueryChange: (query) => Effect.runSync(SubscriptionRef.set(paletteQuery, query)),
    })
    const commands = yield* ScopedRef.fromAcquire(makeCommands)
    const paletteDialog = yield* Dialog.make({ id: "devtools-palette-dialog",
      onOpenChange: (active) => {
        Effect.runSync(SubscriptionRef.set(paletteOpen, active))
        Bool.match(active, { onTrue: constVoid, onFalse: () => ScopedRef.getUnsafe(commands).instance.api.setQuery("") })
      },
      // Release subscriptions for old cache keys and journal sequence numbers.
      onOpenChangeComplete: active => Bool.match(active, {
        onTrue: constVoid,
        onFalse: () => Effect.runSync(ScopedRef.set(commands, makeCommands)),
      }),
    })
    const renderStates = yield* makeRenderStateControls(options.controls)
    const traceView = yield* SegmentedControl.make<TraceViewMode>({ id: "devtools-trace-view",
      defaultValue: initialPrefs.traceView ?? "spans",
      onValueChange: value => Option.match(traceViewOf(value), {
        onNone: constVoid,
        onSome: traceView => Effect.runSync(savePref({ traceView })),
      }),
    })
    const scaleMode = yield* SegmentedControl.make<ScaleMode>({ id: "devtools-scale-mode",
      defaultValue: initialPrefs.scaleMode ?? "fit",
      onValueChange: value => Option.match(scaleOf(value), {
        onNone: constVoid,
        onSome: scaleMode => Effect.runSync(savePref({ scaleMode })),
      }),
    })
    const followSwitch = yield* Switch.make({ id: "devtools-follow-switch",
      defaultChecked: initialPrefs.followFocused ?? false,
      onCheckedChange: (checked) => {
        Effect.runSync(SubscriptionRef.set(followFocused, checked))
        Effect.runSync(savePref({ followFocused: checked }))
        options.controls.setFollowFocused?.(checked)
      },
    })
    const tabPopover = yield* Popover.make({ id: "devtools-tab-popover" })
    const splitPane = yield* Resizable.make({ id: "devtools-split-pane", orientation: "horizontal", autoSaveId: "adeptus:devtools:inspector" })
    const topToolbar = yield* Toolbar.make({ id: "devtools-top-toolbar", orientation: "horizontal" })
    const scrubToolbar = yield* Toolbar.make({ id: "devtools-scrub-toolbar", orientation: "horizontal" })
    const scrubSlider = yield* Slider.make({ id: "devtools-scrub-slider",
      min: 0,
      max: 100,
      step: 1,
      defaultValue: 100,
      onValueChange: val => Arr.match(sequences(SubscriptionRef.getUnsafe(entries)), {
        onEmpty: constVoid,
        onNonEmpty: seqs => {
          const last = seqs.length - 1
          const index = Math.min(last, Math.max(0, Math.round((val / 100) * last)))
          for (const seq of Option.toArray(Arr.get(seqs, index))) {
            Effect.runSync(travelTo(Bool.match(index === last, { onTrue: constUndefined, onFalse: () => seq })))
          }
        },
      }),
    })
    const timelineScroll = yield* ScrollArea.make({ id: "devtools-timeline-scroll" })
    const inspectorScroll = yield* ScrollArea.make({ id: "devtools-inspector-scroll" })
    const cacheAccordion = yield* Accordion.make({ id: "devtools-cache-accordion", multiple: true })
    const { syncAncestors, ...selection } = yield* makeAncestorSelection({
      open, claimed, picking, travelling, mainTabs, inspectorTabs, controls: options.controls, mode: options.mode,
    })
    const routeTree = yield* Tree.make({ id: "devtools-route-tree", mode: "single" })
    const separator = yield* Separator.make({ id: "devtools-separator", orientation: "horizontal" })

    const navigations = new Map<string, number>()
    const actionStarts = new Map<string, number>()
    const owner = (event: Journal.RouterEvent, id: number) => `${event.origin ?? "client"}:${id}`
    const groupOf = Match.type<Journal.RouterEvent>().pipe(
      Match.tag("NavigationStarted", event => {
        navigations.set(owner(event, event.navigation), event.at)
        const verb = Match.value(event.by).pipe(
          Match.when("initial", () => "INITIAL"),
          Match.when("redirect", () => "REDIRECT"),
          Match.orElse(() => event.kind.toUpperCase()),
        )
        return { verb, href: event.href, by: event.by, navId: event.navigation }
      }),
      Match.when({ _tag: "ActionRun", status: "pending" }, event => {
        actionStarts.set(owner(event, event.run), event.at)
        return { verb: "SUBMIT", href: event.href, by: "user" }
      }),
      Match.orElse(constUndefined),
    )
    // rowOf asks for a start only when it consumes the matching end.
    const takeStart = (starts: Map<string, number>, key: string) => {
      const at = starts.get(key)
      starts.delete(key)
      return at
    }
    let captureId = 0
    const toTimelineEntry = (event: Journal.RouterEvent): TimelineEntry => {
      const groupHeader = groupOf(event)
      const row = Rows.rowOf(event, {
        navigation: id => takeStart(navigations, owner(event, id)),
        action: run => takeStart(actionStarts, owner(event, run)),
      })
      const numbered = Option.liftPredicate(event.seq, seq => seq > 0)
      return {
        ...(event._tag === "TransportRecorded" && { captureId: ++captureId }),
        // A seq of zero marks an event outside the router's own numbering.
        seq: Option.match(numbered, { onNone: () => "·", onSome: String }),
        at: event.at,
        row,
        raw: event,
        boundary: groupHeader !== undefined,
        key: keyOfEvent(event),
        route: Option.getOrUndefined(Option.map(Option.liftPredicate(event, e => "route" in e), e => e.route)),
        // Server and client sequences both start at 1. Only the local router owns travel.
        journalSeq: Option.getOrUndefined(Option.filter(numbered, () => event.origin !== "server")),
        groupHeader,
      }
    }

    const size = Math.max(0, Math.trunc(options.size))
    const append = <A>(prev: ReadonlyArray<A>, batch: ReadonlyArray<A>): ReadonlyArray<A> => {
      const start = Math.max(0, prev.length + batch.length - size)
      return Bool.match(start === 0, {
        onTrue: () => prev.concat(batch),
        onFalse: () => {
          const next = prev.slice(start)
          for (let i = Math.max(0, batch.length - size); i < batch.length; i++) next.push(batch[i])
          return next
        },
      })
    }
    const whenRecording = (publish: Effect.Effect<void>) =>
      Effect.asVoid(Effect.when(publish, Effect.map(SubscriptionRef.get(paused), Bool.not)))
    // A standalone Panel can receive events or import a journal without Devtools.layer.
    const forPanel = (current: Policy, batch: ReadonlyArray<Journal.RouterEvent>) =>
      batch.filter(event => accepts(current, event)).map(withoutActionFields)
    const publishEvents = Effect.fnUntraced(function*(batch: Arr.NonEmptyReadonlyArray<Journal.RouterEvent>) {
      const current = yield* SubscriptionRef.get(policy)
      const events = forPanel(current, batch)
      const rows = events.map(toTimelineEntry)
      yield* Effect.when(Effect.andThen(
        SubscriptionRef.update(rawEvents, prev => append(prev, events)),
        SubscriptionRef.update(entries, prev => append(prev, rows)),
      ), Effect.succeed(rows.length > 0))
    }, whenRecording)
    const ingestEvents = (batch: ReadonlyArray<Journal.RouterEvent>) =>
      Arr.match(batch, { onEmpty: () => Effect.void, onNonEmpty: publishEvents })

    const ingestEvent = (event: Journal.RouterEvent) => ingestEvents([event])

    const replaceEvents = (list: ReadonlyArray<Journal.RouterEvent>): Effect.Effect<void> =>
      Effect.gen(function*() {
        navigations.clear()
        actionStarts.clear()
        // A replacement is a different recording. Never follow an operation
        // with the same id into a different tab.
        const current = yield* SubscriptionRef.get(policy)
        yield* SubscriptionRef.set(policy, { ...current, chain: undefined })
        const retained = append([], forPanel(current, list))
        const built = retained.map(toTimelineEntry)
        yield* SubscriptionRef.set(rawEvents, retained)
        yield* SubscriptionRef.set(entries, built)
        yield* SubscriptionRef.set(selectedEntry, undefined)
        yield* SubscriptionRef.set(navigationEntry, undefined)
        yield* SubscriptionRef.set(connections, initialConnections)
      })

    const publishDomChange = Effect.fnUntraced(function*(present: Arr.NonEmptyReadonlyArray<Element>) {
      // MutationObserver reports changes from the app as well as the router.
      // The last journal sequence is not evidence that it caused this mutation.
      const entry: TimelineEntry = {
        seq: "·",
        at: yield* Clock.currentTimeMillis,
        row: { kind: "dom", tag: "dom", title: "dom", detail: summaryOfElements(present), tone: "neutral" },
        raw: present.slice(0, 12).map(elementPreview),
        boundary: false,
      }
      yield* SubscriptionRef.update(entries, prev => append(prev, [entry]))
    })
    const recordDomChange = Effect.fnUntraced(function*(elements: ReadonlyArray<Element>) {
      const present = elements.filter(el => el.isConnected)
      yield* Arr.match(present, { onEmpty: () => Effect.void, onNonEmpty: publishDomChange })
    }, whenRecording)

    const stepTravel = Effect.fnUntraced(function*(delta: number) {
      const seqs = sequences(yield* SubscriptionRef.get(entries))
      yield* Arr.match(seqs, {
        onEmpty: () => Effect.void,
        onNonEmpty: seqs => Effect.flatMap(SubscriptionRef.get(travelling), current => {
          const last = seqs.length - 1
          const idx = Option.match(Option.fromUndefinedOr(current), { onNone: () => last, onSome: seq => seqs.indexOf(seq) })
          return travelTo(seqs[Math.max(0, Math.min(last, idx + delta))])
        }),
      })
    })

    const setPicked = Effect.fnUntraced(function*(info: ChannelProtocol.PickedElementInfo | null) {
      yield* renderStates.update(info)
      yield* SubscriptionRef.set(picked, info)
      yield* SubscriptionRef.set(picking, false)
      yield* syncAncestors(info)
      Option.match(Option.fromNullOr(info), {
        onSome: () => {
          mainTabs.instance.api.setValue("timeline")
          inspectorTabs.instance.api.setValue("element")
        },
        onNone: () => {
          inspectorTabs.instance.api.setValue("event")
        },
      })
    })

    const downloadText = (filename: string, mime: string, text: string) => {
      const link = options.document.createElement("a")
      link.download = filename
      link.href = `data:${mime};charset=utf-8,${encodeURIComponent(text)}`
      options.document.body.append(link)
      link.click()
      link.remove()
    }

    return {
      mode: options.mode,
      controls: options.controls,
      open,
      claimed,
      entries,
      rawEvents,
      snapshot,
      instances,
      instanceQuery,
      instanceTree,
      snapshotAt,
      now,
      impactedKeys,
      picked,
      ...selection,
      picking,
      xrayActive,
      replayInfo,
      connections,
      navigationEntry,
      selectedEntry,
      diffRevision,
      travelling,
      runStatus,
      policy,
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
      redaction,
      drawerInset,
      setNetworkProfile,
      savePref,
      resetLayout,
      toggleCompareGroup,
      mainTabs,
      inspectorTabs,
      paletteDialog,
      get paletteCommands() { return ScopedRef.getUnsafe(commands) },
      renderStateControls: renderStates.handles,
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
      routeTree,
      separator,
      ingestEvent,
      ingestEvents,
      replaceEvents,
      recordDomChange,
      travelTo,
      stepTravel,
      setPicked,
      downloadText,
    }
  })
