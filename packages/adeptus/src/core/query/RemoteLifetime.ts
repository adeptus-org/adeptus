import { Clock, Effect, Option, Ref, Schema } from "effect"
import { elapsedMillis } from "../effect/Elapsed"
import { Lifetime, remainingAt } from "../cache/CacheContract"
import { combined, directivesOf, Seconds } from "../cache/Freshness"
import { markNoStore, NoStoreSeen, QueryAttempt } from "./ReadPolicy"

/** The server's Store and HTTP caches have separate reuse policies. The former
 * sends a relative lifetime, or JSON null for a result nobody may retain. */
export const lifetimeHeader = "x-router-lifetime"
export const lifetimeJson = /*#__PURE__*/ Schema.fromJsonString(
  /*#__PURE__*/ Schema.toCodecJson(/*#__PURE__*/ Schema.NullOr(Lifetime)),
)
const decodeLifetime = /*#__PURE__*/ Schema.decodeUnknownEffect(lifetimeJson)
const decodeAge = /*#__PURE__*/ Schema.decodeUnknownOption(Seconds)

/** Charge elapsed request time and intermediary Age once, without assuming that
 * the two clocks agree. Even an intermediary can tighten the policy to no-store. */
export const restrictLifetime = /*#__PURE__*/ Effect.fnUntraced(function* (headers: Headers, started: bigint) {
  const lifetime = yield* decodeLifetime(headers.get(lifetimeHeader))
  const age = Option.getOrElse(decodeAge(headers.get("age")), () => 0) * 1000
  const elapsed = elapsedMillis(started, yield* Clock.monotonicTimeNanos) + age
  const reusable = Option.filter(
    Option.fromNullOr(lifetime),
    () => !directivesOf(headers.get("cache-control") ?? "").has("no-store"),
  )
  const limit = Option.match(reusable, {
    onNone: () => ({ freshFor: 0, staleFor: 0, keep: false }),
    onSome: (limit) => {
      const { freshFor, usableFor } = remainingAt(limit, 0, elapsed)
      const staleFor = Option.match(Option.fromNullOr(usableFor), {
        onNone: () => Infinity,
        onSome: (usable) => Math.max(0, usable - freshFor),
      })
      return { freshFor, staleFor, keep: true }
    },
  })
  yield* Effect.when(Effect.map(NoStoreSeen, markNoStore), Effect.succeed(!limit.keep))
  // Direct calls still validate the transport contract. Only a timed read
  // has a Store entry whose lifetime needs to be bounded.
  yield* Option.match(yield* Effect.serviceOption(QueryAttempt), {
    onNone: () => Effect.void,
    onSome: ({ remote }) => Ref.update(remote, (prior) => combined(prior, Option.some(limit))),
  })
})
