import { Context, Effect, Option, Predicate, PubSub } from "effect"
import { carryOperation } from "../journal/OperationEnvelope"
import type { ExpiryBatch } from "./CacheContract"

/** The initiator can correlate local notifications across fibers. The cache
 * publishes facts about keys, never instructions for rendering a screen. */
export class ExpiryOrigin extends Context.Service<ExpiryOrigin, object>()("adeptus/cache/ExpiryOrigin") {}

// Local correlation, like the journal's operation, ends at the subscriber.
// It is not part of the batch schema, copies, or pending navigations.
const marker = Symbol("adeptus/cache/origin")
export const originOf = (event: ExpiryBatch) =>
  Option.map(Option.liftPredicate(event, Predicate.hasProperty(marker)), (marked) => marked[marker])

export const publishExpiry = (
  batches: PubSub.PubSub<ExpiryBatch>,
  keys: ReadonlyArray<string>,
  cause: ExpiryBatch["cause"],
  requested: ReadonlyArray<string>,
) =>
  Effect.flatMap(Effect.serviceOption(ExpiryOrigin), (origin) => {
    const event = carryOperation({ keys, cause, ...(cause === "explicit" && { requested: [...requested] }) })
    return PubSub.publish(
      batches,
      Option.match(origin, {
        onNone: () => event,
        onSome: (value) => Object.defineProperty(event, marker, { value }),
      }),
    )
  })
