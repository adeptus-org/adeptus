import {
  Array as Arr,
  Boolean as Bool,
  Clock,
  Context,
  Duration,
  Effect,
  Layer,
  Match,
  Option,
  PubSub,
  Stream,
  String as Str,
  SubscriptionRef,
} from "effect"
import type { Scope } from "effect"
import { constUndefined } from "effect/Function"
import type { Journal } from "@adeptus/core"
import { ScrollArea, Slider, Toolbar } from "@adeptus/ui"
import type { ScrollAreaHandle, SliderHandle, ToolbarHandle } from "@adeptus/ui"
import { BoundedLog } from "./BoundedLog"
import type { BridgeCommand } from "./BridgeProtocol"
import { initialConnections } from "./ConnectionSelection"
import { withoutActionFields } from "./Metadata"
import { accepts, initialPolicy, type Policy } from "./RecordingPolicy"
import * as Rows from "./Rows"
import { DevtoolsStore } from "./Store"
import { timelineWindow } from "./TimelineModel"

/**
 * One row of the recording: the event it shows or the group it heads, and its place
 * in the journal.
 *
 * @since 0.1.0
 * @category DevTools
 */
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
  readonly groupHeader?:
    | {
        readonly verb: string
        readonly href: string
        readonly by?: string | undefined
        readonly navId?: number | undefined
      }
    | undefined
}

/** The repro pack a recording was replaced with. */
export interface ReplayInfo {
  readonly filename: string
  readonly createdAt: string
  readonly count: number
}

/** What one change did to the recording, for whoever follows it batch by batch. */
export type TimelineChange =
  | {
      readonly _tag: "Appended"
      /** The events kept from the batch, and the rows kept of it: a row of a DOM
       * change has no event. */
      readonly events: ReadonlyArray<Journal.RouterEvent>
      readonly entries: ReadonlyArray<TimelineEntry>
      /** The oldest events and rows the batch pushed out, oldest first. */
      readonly droppedEvents: ReadonlyArray<Journal.RouterEvent>
      readonly droppedEntries: ReadonlyArray<TimelineEntry>
      /** Events kept after it. */
      readonly kept: number
      /** The panel's own time to record it. */
      readonly took: Duration.Duration
    }
  | {
      readonly _tag: "Replaced"
      /** The recording that took the place of the one before. */
      readonly events: BoundedLog<Journal.RouterEvent>
      readonly entries: BoundedLog<TimelineEntry>
      readonly kept: number
      readonly took: Duration.Duration
    }

/** The items `next` no longer keeps of `previous` after `added` were appended to it, oldest first. */
const pushedOut = <A>(previous: BoundedLog<A>, next: BoundedLog<A>, added: number) =>
  previous.oldest(previous.size + Math.min(added, next.capacity) - next.size)

/**
 * The recording: the router events a panel keeps, the rows it draws of them, how
 * it filters and groups them, and travel through them.
 *
 * @since 0.2.0
 * @category DevTools
 */
export interface TimelineShape {
  /** The latest rows, the latest events: each batch appends to them without copying what they keep. */
  readonly entries: SubscriptionRef.SubscriptionRef<BoundedLog<TimelineEntry>>
  readonly rawEvents: SubscriptionRef.SubscriptionRef<BoundedLog<Journal.RouterEvent>>
  /** Subscribes now: the stream holds each change of the recorded events after it. */
  readonly changes: Effect.Effect<Stream.Stream<TimelineChange>, never, Scope.Scope>
  readonly policy: SubscriptionRef.SubscriptionRef<Policy>
  readonly paused: SubscriptionRef.SubscriptionRef<boolean>
  readonly searchQuery: SubscriptionRef.SubscriptionRef<string>
  readonly shownKinds: SubscriptionRef.SubscriptionRef<ReadonlySet<Rows.Kind>>
  readonly collapsedGroups: SubscriptionRef.SubscriptionRef<ReadonlySet<string>>
  /** How many of the latest operations the timeline draws. */
  readonly timelineWindow: SubscriptionRef.SubscriptionRef<number>
  readonly navigationEntry: SubscriptionRef.SubscriptionRef<TimelineEntry | undefined>
  readonly selectedEntry: SubscriptionRef.SubscriptionRef<TimelineEntry | undefined>
  /** Counts state diffs that arrived from a tab: the event view reads them again on each. */
  readonly diffRevision: SubscriptionRef.SubscriptionRef<number>
  readonly travelling: SubscriptionRef.SubscriptionRef<number | undefined>
  readonly replayInfo: SubscriptionRef.SubscriptionRef<ReplayInfo | undefined>
  readonly comparePair: SubscriptionRef.SubscriptionRef<readonly [string, string] | undefined>
  readonly scrubToolbar: ToolbarHandle
  readonly scrubSlider: SliderHandle
  readonly timelineScroll: ScrollAreaHandle
  readonly ingestEvents: (events: ReadonlyArray<Journal.RouterEvent>) => Effect.Effect<void>
  readonly replaceEvents: (events: ReadonlyArray<Journal.RouterEvent>) => Effect.Effect<void>
  readonly recordDomChange: (elements: ReadonlyArray<Element>) => Effect.Effect<void>
  readonly travelTo: (seq: number | undefined) => Effect.Effect<void>
  readonly stepTravel: (delta: number) => Effect.Effect<void>
  readonly toggleCompareGroup: (groupId: string) => Effect.Effect<void>
}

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

const sequences = (list: BoundedLog<TimelineEntry>) =>
  Array.from(list, (e) => e.journalSeq).filter((seq): seq is number => seq !== undefined && seq > 0)

const keyOfEvent = Match.type<Journal.RouterEvent>().pipe(
  Match.tag(
    "LoaderStarted",
    "LoaderEnded",
    "LoadJoined",
    "CacheHit",
    "OptimisticUpdated",
    "LateEntrySettled",
    (event) => event.key,
  ),
  Match.tag("KeysExpired", (event) => event.keys[0]),
  Match.orElse(constUndefined),
)

const make = Effect.fnUntraced(function* (options: { readonly size: number }) {
  const { connections, controls } = yield* DevtoolsStore
  const size = Math.max(0, Math.trunc(options.size))
  const entries = yield* SubscriptionRef.make(BoundedLog.empty<TimelineEntry>(size))
  const rawEvents = yield* SubscriptionRef.make(BoundedLog.empty<Journal.RouterEvent>(size))
  const changed = yield* Effect.acquireRelease(PubSub.unbounded<TimelineChange>(), PubSub.shutdown)
  const changes = Effect.map(PubSub.subscribe(changed), Stream.fromSubscription)
  const policy = yield* SubscriptionRef.make(initialPolicy)
  const paused = yield* SubscriptionRef.make(false)
  const searchQuery = yield* SubscriptionRef.make("")
  const shownKinds = yield* SubscriptionRef.make<ReadonlySet<Rows.Kind>>(new Set(Rows.Kind.literals))
  const collapsedGroups = yield* SubscriptionRef.make<ReadonlySet<string>>(new Set())
  const shownOperations = yield* SubscriptionRef.make(timelineWindow)
  const navigationEntry = yield* SubscriptionRef.make<TimelineEntry | undefined>(undefined)
  const selectedEntry = yield* SubscriptionRef.make<TimelineEntry | undefined>(undefined)
  const diffRevision = yield* SubscriptionRef.make(0)
  const travelling = yield* SubscriptionRef.make<number | undefined>(undefined)
  const replayInfo = yield* SubscriptionRef.make<ReplayInfo | undefined>(undefined)
  const comparePair = yield* SubscriptionRef.make<readonly [string, string] | undefined>(undefined)

  const toggleCompareGroup = (groupId: string): Effect.Effect<void> =>
    SubscriptionRef.update(comparePair, (prev) =>
      Bool.match(prev?.includes(groupId) ?? false, {
        onTrue: constUndefined,
        onFalse: (): readonly [string, string] => [prev?.[1] ?? groupId, groupId],
      }),
    )

  const travelTo = Effect.fnUntraced(function* (seq: number | undefined) {
    yield* SubscriptionRef.update(connections, (current) =>
      Bool.match(current.commit !== undefined, { onTrue: () => initialConnections, onFalse: () => current }),
    )
    yield* SubscriptionRef.set(travelling, seq)
    controls.command(
      Option.match(Option.fromUndefinedOr(seq), {
        onNone: (): BridgeCommand => ({ _tag: "Resume" }),
        onSome: (target): BridgeCommand => ({ _tag: "Travel", seq: target }),
      }),
    )
  })

  const scrubToolbar = yield* Toolbar.make({ id: "devtools-scrub-toolbar", orientation: "horizontal" })
  const scrubSlider = yield* Slider.make({
    id: "devtools-scrub-slider",
    min: 0,
    max: 100,
    step: 1,
    defaultValue: 100,
    onValueChange: (val) => {
      const seqs = sequences(SubscriptionRef.getUnsafe(entries))
      const last = seqs.length - 1
      const index = Math.min(last, Math.max(0, Math.round((val / 100) * last)))
      const seq = Arr.get(seqs, index)
      if (Option.isSome(seq)) {
        Effect.runSync(travelTo(Bool.match(index === last, { onTrue: constUndefined, onFalse: () => seq.value })))
      }
    },
  })
  const timelineScroll = yield* ScrollArea.make({ id: "devtools-timeline-scroll" })

  const navigations = new Map<string, number>()
  const actionStarts = new Map<string, number>()
  const owner = (event: Journal.RouterEvent, id: number) => `${event.origin ?? "client"}:${id}`
  const groupOf = Match.type<Journal.RouterEvent>().pipe(
    Match.tag("NavigationStarted", (event) => {
      navigations.set(owner(event, event.navigation), event.at)
      const verb = Match.value(event.by).pipe(
        Match.when("initial", () => "INITIAL"),
        Match.when("redirect", () => "REDIRECT"),
        Match.orElse(() => event.kind.toUpperCase()),
      )
      return { verb, href: event.href, by: event.by, navId: event.navigation }
    }),
    Match.when({ _tag: "ActionRun", status: "pending" }, (event) => {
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
      navigation: (id) => takeStart(navigations, owner(event, id)),
      action: (run) => takeStart(actionStarts, owner(event, run)),
    })
    const numbered = Option.liftPredicate(event.seq, (seq) => seq > 0)
    return {
      ...(event._tag === "TransportRecorded" && { captureId: ++captureId }),
      // A seq of zero marks an event outside the router's own numbering.
      seq: Option.match(numbered, { onNone: () => "·", onSome: String }),
      at: event.at,
      row,
      raw: event,
      boundary: groupHeader !== undefined,
      key: keyOfEvent(event),
      route: Option.getOrUndefined(
        Option.map(
          Option.liftPredicate(event, (e) => "route" in e),
          (e) => e.route,
        ),
      ),
      // Server and client sequences both start at 1. Only the local router owns travel.
      journalSeq: Option.getOrUndefined(Option.filter(numbered, () => event.origin !== "server")),
      groupHeader,
    }
  }

  const whenRecording = (publish: Effect.Effect<void>) =>
    Effect.asVoid(Effect.when(publish, Effect.map(SubscriptionRef.get(paused), Bool.not)))
  // A standalone Panel can receive events or import a journal without Devtools.layer.
  const forPanel = (current: Policy, batch: ReadonlyArray<Journal.RouterEvent>) =>
    batch.filter((event) => accepts(current, event)).map(withoutActionFields)
  const record = Effect.fnUntraced(function* (batch: Arr.NonEmptyReadonlyArray<Journal.RouterEvent>) {
    const current = yield* SubscriptionRef.get(policy)
    const events = forPanel(current, batch)
    if (events.length === 0) return Option.none()
    const rows = events.map(toTimelineEntry)
    const previous = yield* SubscriptionRef.get(rawEvents)
    const next = previous.append(events)
    const previousRows = yield* SubscriptionRef.get(entries)
    const nextRows = previousRows.append(rows)
    yield* SubscriptionRef.set(rawEvents, next)
    yield* SubscriptionRef.set(entries, nextRows)
    const keptFrom = Math.max(0, events.length - size)
    return Option.some({
      events: events.slice(keptFrom),
      entries: rows.slice(keptFrom),
      droppedEvents: pushedOut(previous, next, events.length),
      droppedEntries: pushedOut(previousRows, nextRows, rows.length),
      kept: next.size,
    })
  })
  const publishEvents = Effect.fnUntraced(function* (batch: Arr.NonEmptyReadonlyArray<Journal.RouterEvent>) {
    const [took, recorded] = yield* Effect.timed(record(batch))
    if (Option.isSome(recorded)) {
      yield* PubSub.publish(changed, { _tag: "Appended", ...recorded.value, took })
    }
  }, whenRecording)
  const ingestEvents = (batch: ReadonlyArray<Journal.RouterEvent>) =>
    Arr.match(batch, { onEmpty: () => Effect.void, onNonEmpty: publishEvents })

  const replace = Effect.fnUntraced(function* (list: ReadonlyArray<Journal.RouterEvent>) {
    navigations.clear()
    actionStarts.clear()
    // A replacement is a different recording. Never follow an operation
    // with the same id into a different tab.
    const current = yield* SubscriptionRef.get(policy)
    yield* SubscriptionRef.set(policy, { ...current, chain: undefined })
    const retained = BoundedLog.from(size, forPanel(current, list))
    const rows = BoundedLog.from(size, retained.items.map(toTimelineEntry))
    yield* SubscriptionRef.set(rawEvents, retained)
    yield* SubscriptionRef.set(entries, rows)
    yield* SubscriptionRef.set(selectedEntry, undefined)
    yield* SubscriptionRef.set(navigationEntry, undefined)
    yield* SubscriptionRef.set(connections, initialConnections)
    return { events: retained, entries: rows, kept: retained.size }
  })
  const replaceEvents = Effect.fnUntraced(function* (list: ReadonlyArray<Journal.RouterEvent>) {
    const [took, replaced] = yield* Effect.timed(replace(list))
    yield* PubSub.publish(changed, { _tag: "Replaced", ...replaced, took })
  })

  const publishDomChange = Effect.fnUntraced(function* (present: Arr.NonEmptyReadonlyArray<Element>) {
    // MutationObserver reports changes from the app as well as the router.
    // The last journal sequence is not evidence that it caused this mutation.
    const entry: TimelineEntry = {
      seq: "·",
      at: yield* Clock.currentTimeMillis,
      row: { kind: "dom", tag: "dom", title: "dom", detail: summaryOfElements(present), tone: "neutral" },
      raw: present.slice(0, 12).map(elementPreview),
      boundary: false,
    }
    const previous = yield* SubscriptionRef.get(entries)
    const next = previous.append([entry])
    yield* SubscriptionRef.set(entries, next)
    return {
      events: [],
      entries: next.capacity > 0 ? [entry] : [],
      droppedEvents: [],
      droppedEntries: pushedOut(previous, next, 1),
      kept: (yield* SubscriptionRef.get(rawEvents)).size,
    }
  })
  const recordDomChange = Effect.fnUntraced(function* (elements: ReadonlyArray<Element>) {
    const present = elements.filter((el) => el.isConnected)
    if (!Arr.isArrayNonEmpty(present)) return
    const [took, recorded] = yield* Effect.timed(publishDomChange(present))
    yield* PubSub.publish(changed, { _tag: "Appended", ...recorded, took })
  }, whenRecording)

  const stepTravel = Effect.fnUntraced(function* (delta: number) {
    const seqs = sequences(yield* SubscriptionRef.get(entries))
    yield* Arr.match(seqs, {
      onEmpty: () => Effect.void,
      onNonEmpty: (seqs) =>
        Effect.flatMap(SubscriptionRef.get(travelling), (current) => {
          const last = seqs.length - 1
          const idx = Option.match(Option.fromUndefinedOr(current), {
            onNone: () => last,
            onSome: (seq) => seqs.indexOf(seq),
          })
          return travelTo(seqs[Math.max(0, Math.min(last, idx + delta))])
        }),
    })
  })

  return Timeline.of({
    entries,
    rawEvents,
    changes,
    policy,
    paused,
    searchQuery,
    shownKinds,
    collapsedGroups,
    timelineWindow: shownOperations,
    navigationEntry,
    selectedEntry,
    diffRevision,
    travelling,
    replayInfo,
    comparePair,
    scrubToolbar,
    scrubSlider,
    timelineScroll,
    ingestEvents,
    replaceEvents,
    recordDomChange,
    travelTo,
    stepTravel,
    toggleCompareGroup,
  })
})

/**
 * The recording of a panel as a service.
 *
 * @since 0.2.0
 * @category DevTools
 */
export class Timeline extends Context.Service<Timeline, TimelineShape>()("adeptus-devtools/Timeline") {
  /** Keeps the latest `size` events and rows. */
  static readonly layer = (options: { readonly size: number }): Layer.Layer<Timeline, never, DevtoolsStore> =>
    Layer.effect(Timeline, make(options))
}
