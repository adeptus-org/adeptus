import { Boolean as Bool, Match, Option, Schema } from "effect"
import { constVoid } from "effect/Function"
import { formatMs } from "./TraceLabels"
import type { Journal } from "@adeptus/core"

const Milestone = Schema.Struct({
  kind: Schema.Literals(["start", "commit", "end", "hydration", "adoption"]),
  label: Schema.String,
  atMs: Schema.Number,
})
type Milestone = typeof Milestone.Type

const labels: Record<Milestone["kind"], string> = {
  start: "Navigation start",
  commit: "Logical commit",
  end: "Navigation end",
  hydration: "Hydration decision",
  adoption: "DOM adopted",
}

// Only timed work counts here. The next event could arrive minutes later,
// and two intervals from concurrent fibers can cover the same wall time.
const measuredAfter = (events: ReadonlyArray<Journal.RouterEvent>, commit: number) => {
  const intervals = events
    .filter(
      (event): event is Journal.RouterEvent & { readonly millis: number } =>
        "millis" in event && event.millis !== undefined && event.millis > 0 && event.at > commit,
    )
    .map((event) => ({ from: event.at - event.millis, to: event.at }))
  let cursor = commit
  let total = 0
  for (const { from, to } of intervals.sort((a, b) => a.from - b.from)) {
    total += Math.max(0, to - Math.max(cursor, from))
    cursor = Math.max(cursor, to)
  }
  return total
}

/** The ruler starts with the first group event. An initial navigation may have
 * earlier preparation events, so use its actual start for the header duration. */
export const timelineTiming = (events: ReadonlyArray<Journal.RouterEvent>) => {
  const origin = events[0]?.at ?? 0
  const milestones: Array<Milestone> = []
  const mark = (kind: Milestone["kind"], at: number) => {
    milestones.push({ kind, label: labels[kind], atMs: at - origin })
  }
  let start = Option.none<number>()
  let end = Option.none<number>()
  let commit = Option.none<number>()
  const visit = Match.type<Journal.RouterEvent>().pipe(
    Match.when({ _tag: "NavigationEnded", outcome: "committed" }, ({ at }) => {
      end = commit = Option.some(at)
      mark("commit", at)
    }),
    Match.when({ _tag: "ActionRun", status: "pending" }, ({ at }) => {
      start = Option.some(at)
    }),
    Match.when({ _tag: "RenderPhaseRecorded", plan: "adopt" }, ({ at }) => mark("adoption", at)),
    Match.tags({
      NavigationStarted: ({ at }) => {
        start = Option.some(at)
        mark("start", at)
      },
      NavigationEnded: ({ at }) => {
        end = Option.some(at)
        mark("end", at)
      },
      HydrationDecided: ({ at }) => mark("hydration", at),
      ActionRun: ({ at }) => {
        end = Option.some(at)
      },
    }),
    Match.orElse(constVoid),
  )
  events.forEach(visit)
  const elapsed = Option.getOrUndefined(Option.zipWith(start, end, (from, to) => Math.max(0, to - from)))
  const afterCommitMs = Option.match(commit, {
    onNone: () => 0,
    onSome: (at) => measuredAfter(events, at),
  })
  return { milestones, elapsed, afterCommitMs }
}

export const timeLabel = Match.type<number>().pipe(
  Match.when(0, () => "0ms"),
  Match.orElse(formatMs),
)

export const percentage = (ms: number, scale: number) =>
  Bool.match(scale > 0, {
    onTrue: () => Math.max(0, Math.min(100, (ms / scale) * 100)),
    onFalse: () => 0,
  })

/** Very short spans get labels outside the bar, never a minimum duration. */
export const spanPosition = (start: number, duration: number, scale: number) => {
  const left = percentage(start, scale)
  return { left, width: Math.min(100 - left, percentage(duration, scale)) }
}

const steps = [5, 10, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000, 10000]
const regularTicks = (scale: number) => {
  const step = steps.find((candidate) => scale / candidate <= 4.5) ?? Math.ceil(scale / 4)
  return Array.from({ length: Math.floor(scale / step) + 1 }, (_, index) => {
    const ms = index * step
    return { ms, label: formatMs(ms), pct: percentage(ms, scale) }
  })
}

/**
 * One tick of the timeline's ruler: its time, its label and its position as a
 * percentage of the scale.
 *
 * @since 0.1.0
 * @category DevTools
 */
export type RulerTick = ReturnType<typeof regularTicks>[number]

/**
 * The ticks of a ruler `scale` milliseconds long, from zero: round steps for a scale of
 * 10 ms or more, else its start, middle and end.
 *
 * @since 0.1.0
 * @category DevTools
 */
export const rulerTicks = Match.type<number>().pipe(
  Match.when((scale) => scale >= 10, regularTicks),
  Match.when(
    (scale) => scale > 0,
    (scale) => [0, scale / 2, scale].map((ms) => ({ ms, label: timeLabel(ms), pct: percentage(ms, scale) })),
  ),
  Match.orElse(() => [{ ms: 0, label: timeLabel(0), pct: 0 }]),
)
