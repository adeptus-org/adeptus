import { Context, Effect, Option, PubSub } from "effect"
import { carryOperation } from "../journal/OperationEnvelope"
import type { ExpiryBatch } from "./CacheContract"

/** The initiator can correlate local notifications across fibers. The cache
 * publishes facts about keys, never instructions for rendering a screen. */
export class ExpiryOrigin extends Context.Service<ExpiryOrigin, object>()("adeptus/cache/ExpiryOrigin") {}

// Local correlation, like the journal's operation, ends at the subscriber.
// It is not part of the batch schema, copies, or pending navigations.
const marker = Symbol("adeptus/cache/origin")
export const originOf = (event: ExpiryBatch & { readonly [marker]?: object }) => event[marker]

export const publishExpiry = (
  batches: PubSub.PubSub<ExpiryBatch>,
  keys: ReadonlyArray<string>,
  cause: ExpiryBatch["cause"],
  requested: ReadonlyArray<string>,
) =>
  Effect.flatMap(Effect.serviceOption(ExpiryOrigin), (origin) => {
    const event = carryOperation({ keys, cause, ...(cause === "explicit" && { requested: [...requested] }) })
    if (Option.isSome(origin)) Object.defineProperty(event, marker, { value: origin.value })
    return PubSub.publish(batches, event)
  })
