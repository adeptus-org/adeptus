import { Stream } from "effect"
import type { Journal } from "@adeptus/core"

type RouterEvent = Journal.RouterEvent

/** How much a tab's router has done, as a pop-out lists it. */
export interface Activity {
  readonly events: number
  readonly failures: number
}

export const none: Activity = { events: 0, failures: 0 }

/** A navigation, a loader or an action that ended in failure. */
export const failed = (event: RouterEvent): boolean =>
  (event._tag === "NavigationEnded" && event.outcome === "failed") ||
  (event._tag === "LoaderEnded" && event.outcome === "failure") ||
  (event._tag === "ActionRun" && event.status === "error")

export const count = (activity: Activity, event: RouterEvent): Activity => ({
  events: activity.events + 1,
  failures: activity.failures + Number(failed(event)),
})

/** Each event of a journal with the activity counted up to and including it. */
export const tally = <E, R>(
  events: Stream.Stream<RouterEvent, E, R>,
): Stream.Stream<readonly [RouterEvent, Activity], E, R> =>
  events.pipe(
    Stream.mapAccum(
      () => none,
      (activity, event) => {
        const next = count(activity, event)
        return [next, [[event, next] as const]] as const
      },
    ),
  )
