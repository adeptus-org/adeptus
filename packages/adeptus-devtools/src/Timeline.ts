import { Array as Arr, Boolean as Bool, Clock, Context, Effect, Layer, Match, Option, String as Str, SubscriptionRef } from "effect"
import { constUndefined, constVoid } from "effect/Function"
import type { Journal } from "@adeptus/core"
import { ScrollArea, Slider, Toolbar } from "@adeptus/ui"
import type { ScrollAreaHandle, SliderHandle, ToolbarHandle } from "@adeptus/ui"
import type { BridgeCommand } from "./BridgeProtocol"
import { initialConnections } from "./ConnectionSelection"
import { withoutActionFields } from "./Metadata"
import { accepts, initialPolicy, type Policy } from "./RecordingPolicy"
import * as Rows from "./Rows"
import { DevtoolsStore } from "./Store"
import { timelineWindow } from "./TimelineModel"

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

/** The repro pack a recording was replaced with. */
export interface ReplayInfo {
  readonly filename: string
  readonly createdAt: string
  readonly count: number
}

/**
 * The recording: the router events a panel keeps, the rows it draws of them, how
 * it filters and groups them, and travel through them.
 */
export interface TimelineShape {
  readonly entries: SubscriptionRef.SubscriptionRef<ReadonlyArray<TimelineEntry>>
  readonly rawEvents: SubscriptionRef.SubscriptionRef<ReadonlyArray<Journal.RouterEvent>>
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

const sequences = (list: ReadonlyArray<TimelineEntry>) =>
  list.map(e => e.journalSeq).filter((seq): seq is number => seq !== undefined && seq > 0)

const keyOfEvent = Match.type<Journal.RouterEvent>().pipe(
  Match.tag("LoaderStarted", "LoaderEnded", "CacheHit", "OptimisticUpdated", "LateEntrySettled", event => event.key),
  Match.tag("KeysExpired", event => event.keys[0]),
  Match.orElse(constUndefined),
)

const make = Effect.fnUntraced(function*(options: { readonly size: number }) {
  const { connections, controls } = yield* DevtoolsStore
  const entries = yield* SubscriptionRef.make<ReadonlyArray<TimelineEntry>>([])
  const rawEvents = yield* SubscriptionRef.make<ReadonlyArray<Journal.RouterEvent>>([])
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
    SubscriptionRef.update(comparePair, prev => Bool.match(prev?.includes(groupId) ?? false, {
      onTrue: constUndefined,
      onFalse: (): readonly [string, string] => [prev?.[1] ?? groupId, groupId],
    }))

  const travelTo = Effect.fnUntraced(function*(seq: number | undefined) {
    yield* SubscriptionRef.update(connections, current =>
      Bool.match(current.commit !== undefined, { onTrue: () => initialConnections, onFalse: () => current }))
    yield* SubscriptionRef.set(travelling, seq)
    controls.command(Option.match(Option.fromUndefinedOr(seq), {
      onNone: (): BridgeCommand => ({ _tag: "Resume" }),
      onSome: (target): BridgeCommand => ({ _tag: "Travel", seq: target }),
    }))
  })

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

  const replaceEvents = Effect.fnUntraced(function*(list: ReadonlyArray<Journal.RouterEvent>) {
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

  return Timeline.of({
    entries,
    rawEvents,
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

export class Timeline extends Context.Service<Timeline, TimelineShape>()("adeptus-devtools/Timeline") {
  /** Keeps the latest `size` events and rows. */
  static readonly layer = (options: { readonly size: number }): Layer.Layer<Timeline, never, DevtoolsStore> =>
    Layer.effect(Timeline, make(options))
}
