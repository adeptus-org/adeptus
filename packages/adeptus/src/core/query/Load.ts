import { Effect } from "effect"
import { cacheOwner } from "../cache/CacheKey"
import type { DataKey } from "../Ids"
import type { LoadPlan } from "../loads/Plan"
import { checkedFailure } from "../ResultContract"
import { tagOf } from "./Key"
import { queryTiming, timedLoad } from "./Timing"
import type { Metadata, Fetch } from "./Types"

/** Queries produce the same plan whether read from a route, a resource or
 * another query. A plan has its own attempt clock, never shared across retries. */
export const queryPlan = <A, E, R>(
  key: DataKey,
  definition: Metadata<A, E>,
  tags: () => ReadonlyArray<string>,
  fetch: (options: Fetch) => Effect.Effect<A, E, R>,
) => {
  const timed = timedLoad(key, queryTiming(definition))
  const names = () => [tagOf(definition.name), ...tags()]
  return {
    key,
    staleMillis: definition.staleMillis,
    claim: Effect.void,
    evidence: {
      [cacheOwner]: definition.success.ast,
      schema: definition.success,
    },
    checkFailure: (error: unknown) => checkedFailure(definition, error),
    declaredTags: names,
    tags: names,
    freshness: timed.freshness,
    load: (signal) => timed.attempt((respond, cache) => fetch({ signal, cache, respond })),
  } satisfies LoadPlan<A, E, R>
}
