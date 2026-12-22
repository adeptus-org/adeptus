import { Context, Effect, Option, PubSub, type Fiber } from "effect"
import { carryOperation } from "../journal/OperationEnvelope"
import { queryNameOfKey } from "../query/Key"
import type { ExpiryBatch } from "./CacheContract"

/** The initiator can correlate local notifications across fibers. The cache
 * publishes facts about keys, never instructions for rendering a screen. */
export class ExpiryOrigin extends Context.Service<ExpiryOrigin, object>()("adeptus/cache/ExpiryOrigin") {}

// Local correlation, like the journal's operation, ends at the subscriber.
// It is not part of the batch schema, copies, or pending navigations.
const marker = Symbol("adeptus/cache/origin")
export const originOf = (event: ExpiryBatch & { readonly [marker]?: object }) => event[marker]

/** What was true as the keys were made old, before any subscriber hears of it. */
export interface ExpiredAt {
  /** The loads already running then: their answers may predate the change. */
  readonly before: WeakSet<Fiber.Fiber<unknown, unknown>>
  /** The expired keys the cache had held: loading one again always asks past HTTP caches. */
  readonly known: ReadonlySet<string>
}
const moment = Symbol("adeptus/cache/expiredAt")
export const expiredAtOf = (event: ExpiryBatch & { readonly [moment]?: ExpiredAt }) => event[moment]

/** Whether any load of `key` started since its last expiry is as good as the refresh of
 * these events. An expired query the cache never held could still be answered by an
 * HTTP cache when such a load reads it, so then none is. */
export const renewedSince = (
  events: ReadonlyArray<{ readonly keys: ReadonlyArray<string>; readonly expiredAt?: ExpiredAt | undefined }>,
) => {
  const revalidates = events.every(({ keys, expiredAt }) =>
    keys.every((key) => expiredAt?.known.has(key) || (expiredAt && Option.isNone(queryNameOfKey(key)))),
  )
  return (key: string, load: Fiber.Fiber<unknown, unknown>) => {
    const expiredAt = events.findLast(({ keys }) => keys.includes(key))?.expiredAt
    return revalidates && expiredAt !== undefined && expiredAt.known.has(key) && !expiredAt.before.has(load)
  }
}

export const publishExpiry = (
  batches: PubSub.PubSub<ExpiryBatch>,
  keys: ReadonlyArray<string>,
  cause: ExpiryBatch["cause"],
  requested: ReadonlyArray<string>,
  expiredAt?: ExpiredAt,
) =>
  Effect.flatMap(Effect.serviceOption(ExpiryOrigin), (origin) => {
    const event = carryOperation({ keys, cause, ...(cause === "explicit" && { requested: [...requested] }) })
    if (Option.isSome(origin)) Object.defineProperty(event, marker, { value: origin.value })
    if (expiredAt) Object.defineProperty(event, moment, { value: expiredAt })
    return PubSub.publish(batches, event)
  })
