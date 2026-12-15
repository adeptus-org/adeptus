import { Context, Data, Effect, Fiber, Option } from "effect"
import type { DataKey } from "../Ids"
import type { RouterEvent } from "./Event"

export type Operation = Required<Pick<RouterEvent, "operationId" | "parentIds">>
export type Within = <A, E, R>(work: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>

export type Active = Data.TaggedEnum<{
  Operation: { readonly operation: Operation }
  RefreshRead: { readonly operation: Operation; readonly key: DataKey }
}>
export const Active = /*#__PURE__*/ Data.taggedEnum<Active>()

export const Current = /*#__PURE__*/ Context.Reference<Option.Option<Active>>("adeptus/journal/Operation", {
  defaultValue: Option.none,
})

export const within =
  (active: Active): Within =>
  (work) =>
    Effect.provideService(work, Current, Option.some(active))

/** Synchronous observation points (DOM, cache and timing adapters) have a
 * running fiber. Effectful work reads Current directly. */
export const currentOperation = (fiber = Fiber.getCurrent()) =>
  fiber && Option.getOrUndefined(Option.map(Context.get(fiber.context, Current), (active) => active.operation))
