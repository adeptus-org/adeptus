import { Effect, Option } from "effect"
import type { NavigationId } from "../Ids"
import type { ScreenData } from "../router/screen/State"
import type { RouterPhase, ScreenReason } from "../journal/Event"
import type { resourceTiming } from "./ResourceTiming"
import { RouterInspector } from "./Inspector"

export type QueuePhase = Extract<RouterPhase, `${string}-queue`>

export interface Timing {
  /** Sample only an accepted navigation publication, with the actual prior screen. */
  readonly screen: Option.Option<
    (navigation: NavigationId, reason: ScreenReason, previous: ScreenData, next: ScreenData) => void
  >
  readonly resources?: ReturnType<typeof resourceTiming>
  readonly measure: <A, E, R>(
    work: Effect.Effect<A, E, R>,
    phase: RouterPhase,
    navigation?: NavigationId,
    label?: string,
  ) => Effect.Effect<A, E, R>
  /** Call immediately before forking. Queue time ends when the child starts. */
  readonly scheduled: <A, E, R>(
    work: Effect.Effect<A, E, R>,
    queue: QueuePhase,
    phase: RouterPhase,
    navigation?: NavigationId,
    label?: string,
  ) => Effect.Effect<A, E, R>
}

/** The span a step of the router's own work runs in, for the app's tracer: there
 * whether or not a journal records the step. `References.TracerEnabled` turns it off. */
export const spanned = <A, E, R>(
  work: Effect.Effect<A, E, R>,
  phase: RouterPhase,
  navigation?: NavigationId,
  label?: string,
): Effect.Effect<A, E, R> =>
  work.pipe(
    Effect.withSpan(
      `Router.${phase}`,
      {
        attributes: {
          ...(navigation !== undefined && { "router.navigation": navigation }),
          ...(label !== undefined && { "router.label": label }),
        },
      },
      { captureStackTrace: false },
    ),
  )

/** The router's steps with no journal to record them: each runs in its span and
 * nothing else. */
export const traced: Timing = {
  screen: /*#__PURE__*/ Option.none(),
  measure: spanned,
  scheduled: (work, _queue, phase, navigation, label) => spanned(work, phase, navigation, label),
}

/** The recording implementation travels with the devtools layer; without it the
 * steps are only traced. */
export const make = /*#__PURE__*/ Effect.flatMap(RouterInspector, (inspector) =>
  inspector.enabled && inspector.measurements ? inspector.measurements : Effect.succeed(traced),
)
