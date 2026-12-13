/**
 * How a first screen ends on the server besides its data: the status it answers with,
 * and what it has beyond its data (nothing, its failure, or its resources' states and
 * the entries that ship now and later).
 */
import { Boolean as Bool, Cause, Data, Effect, Option } from "effect"
import type { RouteId } from "../../core/Ids"
import type { ServerPayload, ShippedEntry } from "../../core/ServerPayload"
import type { Pending } from "./DocumentResponse"
import type { PreparedEntry } from "./PayloadTiming"
import type { ResourceStates } from "./RenderScreen"
/** A screen's status when the app says none. */
export const statusOf: { readonly [Kind in ServerPayload["screen"]]: number } = {
  NotFound: 404,
  Invalid: 400,
  Failed: 500,
  Loading: 200,
  Ready: 200,
}

/** A guard's refusal: an error of its own is 403, a defect 500. */
export const refusalStatus = (cause: Cause.Cause<unknown>) =>
  Bool.match(Cause.hasFails(cause), { onTrue: () => 403, onFalse: () => 500 })

/** What a first screen has besides its data: nothing the server draws (it is loading,
 * or its address is none of a route's), the failure of its load, or the states of its
 * resources, with the entries shipped now and those that follow. */
export type Beyond = Data.TaggedEnum<{
  Nothing: {}
  Failed: { readonly entry: Option.Option<ShippedEntry> }
  Resources: {
    readonly states: ReadonlyMap<RouteId, ResourceStates>
    readonly entries: ReadonlyArray<PreparedEntry>
    readonly pending: ReadonlyArray<Pending>
  }
}>
export const Beyond = Data.taggedEnum<Beyond>()

export const nothingMore: Effect.Effect<Beyond> = Effect.succeed(Beyond.Nothing())

export const sameKey = (a: { readonly key: string }, b: { readonly key: string }) => a.key === b.key

