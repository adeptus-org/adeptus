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

export const disabled: Timing = {
  screen: /*#__PURE__*/ Option.none(),
  measure: (work) => work,
  scheduled: (work) => work,
}

/** The instrumentation implementation travels with the devtools layer. */
export const make = /*#__PURE__*/ Effect.flatMap(RouterInspector, (inspector) =>
  inspector.enabled && inspector.measurements ? inspector.measurements : Effect.succeed(disabled),
)
