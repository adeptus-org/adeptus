import type { Journal } from "@adeptus/core"

type RouterEvent = Journal.RouterEvent

/**
 * A stretch of a navigation that no measured work covers (no timed event or action
 * run), in milliseconds from the group's first event.
 *
 * @since 0.1.0
 * @category DevTools
 */
export interface TraceGap {
  readonly startMs: number
  readonly durationMs: number
}

interface Interval {
  readonly from: number
  to: number
}

/** Wall-clock coverage. Concurrent waits count once. The display's minimum
 * bar width and the user's pause between interactions never imply work. */
export const uncovered = (events: ReadonlyArray<RouterEvent>, start: number): ReadonlyArray<TraceGap> => {
  const gaps: Array<TraceGap> = []
  for (const origin of ["client", "server"]) {
    const active = new Map<number, { from: number; initial: boolean }>()
    const actions = new Map<number, number>()
    const windows: Array<Interval> = []
    const spans: Array<Interval> = []
    let initial: Interval | undefined
    let first: number | undefined
    for (const e of events) {
      if (e._tag === "TransportRecorded" || e._tag === "HttpReadRecorded" || (e.origin ?? "client") !== origin) continue
      first ??= e.at
      if (e._tag === "NavigationStarted") {
        initial = undefined
        active.set(e.navigation, { from: e.by === "initial" ? first : e.at, initial: e.by === "initial" })
      } else if (e._tag === "NavigationEnded") {
        const navigation = active.get(e.navigation)
        active.delete(e.navigation)
        if (!navigation) continue
        const interval = { from: navigation.from, to: e.at }
        windows.push(interval)
        if (navigation.initial && e.outcome === "committed") initial = interval
      } else if (initial && e._tag === "HydrationDecided") {
        initial.to = e.at
        if (!e.adopted) initial = undefined
      } else if (initial && e._tag === "RenderPhaseRecorded" && e.plan === "adopt") {
        initial.to = e.at
        initial = undefined
      }
      if (e._tag === "ActionRun") {
        if (e.status === "pending") actions.set(e.run, e.at)
        else {
          const from = actions.get(e.run)
          if (from !== undefined) spans.push({ from, to: e.at })
          actions.delete(e.run)
        }
      } else if ("millis" in e && e.millis !== undefined && e.millis > 0) {
        spans.push({ from: e.at - e.millis, to: e.at })
      }
    }
    if (windows.length === 0) continue
    windows.sort((a, b) => a.from - b.from)
    spans.sort((a, b) => a.from - b.from)
    let index = 0
    let covered = start
    const advance = (to: number) => {
      if (to > covered) {
        // Subtracting fractional samples from epoch milliseconds loses precision.
        // Keep the same tenth of a millisecond as the source measurements.
        const durationMs = Math.round((to - covered) * 10) / 10
        if (durationMs > 0) gaps.push({ startMs: Math.round((covered - start) * 10) / 10, durationMs })
        covered = to
      }
    }
    for (const interval of windows) {
      covered = Math.max(covered, interval.from)
      while (index < spans.length) {
        const span = spans[index]
        if (span === undefined || span.from >= interval.to) break
        advance(span.from)
        covered = Math.max(covered, span.to)
        index++
      }
      advance(interval.to)
    }
  }
  return gaps.sort((a, b) => a.startMs - b.startMs)
}
