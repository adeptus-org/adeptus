import { Effect } from "effect"
import { queryEvidence } from "../cache/CacheContract"
import { cacheOwner } from "../cache/CacheKey"
import type { DataKey } from "../Ids"
import type { LoadPlan } from "../loads/Plan"
import { checkedFailure } from "../ResultContract"
import { tagOf } from "./Key"
import { queryTiming, revalidating, timedLoad } from "./Timing"
import type { Metadata, Fetch } from "./Types"

/** Queries produce the same plan whether read from a route, a resource or
 * another query. A plan has its own attempt clock, never shared across retries. */
export const queryPlan = <A, E, R>(
  key: DataKey,
  definition: Metadata<A, E>,
  tags: () => ReadonlyArray<string>,
  fetch: (options: Fetch) => Effect.Effect<A, E, R>,
  knows: (key: string) => boolean,
) => {
  const timed = timedLoad(key, queryTiming(definition))
  const names = () => [tagOf(definition.name), ...tags()]
  return {
    key,
    staleMillis: definition.staleMillis,
    claim: Effect.void,
    evidence: {
      [cacheOwner]: definition.success.ast,
      [queryEvidence]: { tags: names, error: definition.error.ast },
      schema: definition.success,
    },
    checkFailure: (error: unknown) => checkedFailure(definition, error),
    tags: names,
    freshness: timed.freshness,
    load: (signal, force) =>
      timed.attempt((respond) => fetch({ signal, cache: revalidating(force || knows(key)), respond })),
  } satisfies LoadPlan<A, E, R>
}
