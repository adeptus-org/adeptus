import { Effect, Option } from "effect"
import type { Phase } from "../core/journal/ActionTiming"
import { CurrentRequest } from "./Request"

// Only the local Vite middleware installs this on its own Request. The SSR
// module and the Vite host can load two copies of the library.
export const timingKey: unique symbol = Symbol.for("adeptus/dev/action-timing")
export interface Observer {
  readonly activate: () => void
  readonly begin: (phase: Phase) => () => void
}
export const observer = (request: Request) => (request as Request & { readonly [timingKey]?: Observer })[timingKey]

/** A stage of a request, as a span named by its phase (a fixed vocabulary: no data of the
 * app's becomes a label), and timed for the local dev server when it asked. */
export function stage<A, E, R>(request: Request, phase: Phase, effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> {
  const spanned = Effect.withSpan(effect, "Adeptus.stage." + phase)
  const timing = observer(request)
  if (!timing) return spanned
  return Effect.suspend(() => {
    const finish = timing.begin(phase)
    return Effect.ensuring(spanned, Effect.sync(finish))
  })
}

/** An optional nested operation. Only the category and elapsed time can leave the request. */
export function measure<A, E, R>(
  phase: "database" | "service" | "external",
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> {
  if (phase !== "database" && phase !== "service" && phase !== "external") return effect
  return Effect.flatMap(CurrentRequest, request => Option.isSome(request) ? stage(request.value, phase, effect) : effect)
}
