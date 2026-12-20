import { Boolean as Bool, type Option, Schema } from "effect"
import { LoadError } from "../../errors"
import type { InitialDatum, LateEntry } from "../../ServerPayload"
import { Lifetime } from "../../store/Store"

/** What the server's pending resource supplied to its mounted binding. */
export const Arrival = /*#__PURE__*/ Schema.Union([
  /*#__PURE__*/ Schema.TaggedStruct("Missing", {}),
  /*#__PURE__*/ Schema.TaggedStruct("Once", { value: Schema.Unknown }),
  // A no-cache response already answered this request. Its next read
  // revalidates even when the screen was restored from history.
  /*#__PURE__*/ Schema.TaggedStruct("Adopted", {
    staleOnArrival: /*#__PURE__*/ Schema.optionalKey(/*#__PURE__*/ Schema.Literal(true)),
  }),
  /*#__PURE__*/ Schema.TaggedStruct("Scheduled", {}),
  /*#__PURE__*/ Schema.TaggedStruct("Delivered", {
    value: Schema.Unknown,
    lifetime: Lifetime,
    at: Schema.Number,
    staleOnArrival: /*#__PURE__*/ Schema.optionalKey(/*#__PURE__*/ Schema.Literal(true)),
  }),
  /*#__PURE__*/ Schema.TaggedStruct("Failed", { error: LoadError }),
]).pipe(/*#__PURE__*/ Schema.toTaggedUnion("_tag"))
export type Arrival = typeof Arrival.Type
export const missing = { _tag: "Missing" } as const
/** no-cache and staleTime: 0 supply an answer for this read but no freshness
 * for the next. A finite stale-while-revalidate window still needs a read. */
export const staleByDesign = ({ lifetime, becameStale }: Pick<InitialDatum, "lifetime" | "becameStale">) =>
  !becameStale && lifetime?.freshFor === 0 && lifetime.usableFor === null
export const firstRead = (entry: LateEntry["entry"]): { readonly staleOnArrival?: true } =>
  Bool.match(staleByDesign(entry), { onTrue: () => ({ staleOnArrival: true }), onFalse: () => ({}) })
export const scheduledRead = { _tag: "Scheduled" } as const

export interface Received {
  readonly entry: LateEntry["entry"]
  readonly serverMillis?: number
  readonly receivedAt: Option.Option<number>
}

/** Only the decoded query error is shared. Its route belongs to each reader. */
export type LateDecision =
  | Exclude<Arrival, { readonly _tag: "Failed" }>
  | { readonly _tag: "Failed"; readonly error: unknown }
