import { Effect } from "effect"
import type { NavigationId } from "../Ids"
import type { RouterPhase } from "../journal/Event"
import type { resourceTiming } from "./ResourceTiming"
import { RouterInspector } from "./Inspector"

export interface Timing {
  readonly resources?: ReturnType<typeof resourceTiming>
  readonly measure: <A, E, R>(work: Effect.Effect<A, E, R>, phase: RouterPhase, navigation?: NavigationId, label?: string) => Effect.Effect<A, E, R>
  /** Call immediately before forking. Queue time ends when the child starts. */
  readonly scheduled: <A, E, R>(work: Effect.Effect<A, E, R>, queue: "views-queue" | "session-queue", phase: RouterPhase, navigation?: NavigationId, label?: string) => Effect.Effect<A, E, R>
}

export const disabled: Timing = { measure: (work) => work, scheduled: (work) => work }

/** The instrumentation implementation travels with the devtools layer. */
export const make = Effect.flatMap(RouterInspector, (inspector) =>
  inspector.enabled && inspector.measurements ? inspector.measurements : Effect.succeed(disabled))
