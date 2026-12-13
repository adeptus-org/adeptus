import { Clock, Effect, Option, Schema } from "effect"
import { Lifetime, remainingAt } from "../cache/CacheContract"
import { directivesOf, Seconds } from "../cache/Freshness"
import type { Fetch } from "./Types"

/** The server's Store and HTTP caches have separate reuse policies. The former
 * sends a relative lifetime, or JSON null for a result nobody may retain. */
export const lifetimeHeader = "x-router-lifetime"
export const lifetimeJson = Schema.fromJsonString(Schema.toCodecJson(Schema.NullOr(Lifetime)))
const decodeLifetime = Schema.decodeUnknownEffect(lifetimeJson)
const decodeAge = Schema.decodeUnknownOption(Seconds)

/** Charge elapsed request time and intermediary Age once, without assuming that
 * the two clocks agree. Even an intermediary can tighten the policy to no-store. */
export const restrictLifetime = Effect.fnUntraced(function*(respond: Fetch["respond"], headers: Headers, started: bigint) {
  const lifetime = yield* decodeLifetime(headers.get(lifetimeHeader))
  const age = Option.getOrElse(decodeAge(headers.get("age")), () => 0) * 1000
  const elapsed = Number((yield* Clock.currentTimeNanos) - started) / 1_000_000 + age
  const reusable = Option.filter(Option.fromNullOr(lifetime), () =>
    !directivesOf(headers.get("cache-control") ?? "").has("no-store"))
  respond.restrict?.(Option.match(reusable, {
    onNone: () => ({ freshFor: 0, staleFor: 0, keep: false }),
    onSome: (limit) => {
      const { freshFor, usableFor } = remainingAt(limit, 0, elapsed)
      const staleFor = Option.match(Option.fromNullOr(usableFor), {
        onNone: () => Infinity,
        onSome: (usable) => Math.max(0, usable - freshFor),
      })
      return { freshFor, staleFor, keep: true }
    },
  }))
})
