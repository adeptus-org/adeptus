import { Context, Effect, Layer, Match, Ref, Stream, SubscriptionRef } from "effect"
import { type Evidence, gather, noEvidence } from "./Advisor"
import { BoundedLog } from "./BoundedLog"
import type * as Rows from "./Rows"
import { Timeline, type TimelineChange, type TimelineEntry } from "./Timeline"
import { type Grouping, makeGrouping } from "./TimelineGroups"

/** A row the scrubber can travel to. */
export type Step = TimelineEntry & { readonly journalSeq: number }

export const isStep = (entry: TimelineEntry): entry is Step => entry.journalSeq !== undefined && entry.journalSeq > 0

/** The groups of the recording, read as they are when a view draws. */
export type Groups = Pick<Grouping, "count" | "all" | "newestFirst" | "byId">

/**
 * What the timeline, the scrubber and the advisor draw of the recording, brought up
 * to date by each change at the cost of that change. A new value follows each change.
 */
export interface TimelineIndexState {
  /** The rows kept, as the views see them: brought up to date with the other parts. */
  readonly rows: BoundedLog<TimelineEntry>
  /** Whether older rows were dropped to make room for later ones. */
  readonly trimmed: boolean
  /** Rows kept of each kind. */
  readonly kinds: ReadonlyMap<Rows.Kind, number>
  /** Rows kept that failed. */
  readonly failures: number
  readonly steps: BoundedLog<Step>
  /** What the advisor's checks read. */
  readonly evidence: Evidence
  readonly groups: Groups
}

const count = (counts: Map<Rows.Kind, number>, entry: TimelineEntry, by: number) =>
  counts.set(entry.row.kind, (counts.get(entry.row.kind) ?? 0) + by)

const failed = (entries: ReadonlyArray<TimelineEntry>) => entries.filter((entry) => entry.row.tone === "bad").length

/** The index and the grouping its groups are read from, which only it changes. */
export interface Indexed {
  readonly state: TimelineIndexState
  readonly grouping: Grouping
}

export const emptyIndex = (): Indexed => {
  const grouping = makeGrouping()
  return {
    grouping,
    state: {
      rows: BoundedLog.empty(Infinity),
      trimmed: false,
      kinds: new Map(),
      failures: 0,
      steps: BoundedLog.empty(Infinity),
      evidence: noEvidence,
      groups: grouping,
    },
  }
}

type Appended = Extract<TimelineChange, { readonly _tag: "Appended" }>

const append = (
  { state, grouping }: Indexed,
  { events, entries, droppedEvents, droppedEntries }: Appended,
): Indexed => {
  const kinds = new Map(state.kinds)
  for (const entry of droppedEntries) {
    grouping.drop(entry)
    count(kinds, entry, -1)
  }
  for (const entry of entries) {
    grouping.add(entry)
    count(kinds, entry, 1)
  }
  return {
    grouping,
    state: {
      rows: state.rows.drop(droppedEntries.length).append(entries),
      trimmed: state.trimmed || droppedEntries.length > 0,
      kinds,
      failures: state.failures + failed(entries) - failed(droppedEntries),
      steps: state.steps.drop(droppedEntries.filter(isStep).length).append(entries.filter(isStep)),
      evidence: gather(state.evidence, events, droppedEvents),
      groups: grouping,
    },
  }
}

/** The index after `change`: a replaced recording is indexed afresh. */
export const advance = (index: Indexed, change: TimelineChange): Indexed =>
  Match.value(change).pipe(
    Match.tag("Appended", (appended) => append(index, appended)),
    Match.tag("Replaced", ({ events, entries, kept, took }) =>
      append(emptyIndex(), {
        _tag: "Appended",
        events: events.items,
        entries: entries.items,
        droppedEvents: [],
        droppedEntries: [],
        kept,
        took,
      }),
    ),
    Match.exhaustive,
  )

const make = Effect.gen(function* () {
  const timeline = yield* Timeline
  const initial = emptyIndex()
  const state = yield* SubscriptionRef.make(initial.state)
  const current = yield* Ref.make(initial)
  const changes = yield* timeline.changes
  yield* Effect.forkScoped(
    Stream.runForEach(changes, (change) =>
      Effect.flatMap(
        Ref.updateAndGet(current, (index) => advance(index, change)),
        (next) => SubscriptionRef.set(state, next.state),
      ),
    ),
  )
  return TimelineIndex.of({ state })
})

export class TimelineIndex extends Context.Service<
  TimelineIndex,
  {
    readonly state: SubscriptionRef.SubscriptionRef<TimelineIndexState>
  }
>()("adeptus-devtools/TimelineIndex") {
  static readonly layer: Layer.Layer<TimelineIndex, never, Timeline> = Layer.effect(TimelineIndex, make)
}
