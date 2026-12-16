import { Effect, Option, Result } from "effect"
import { cacheFailureOwner, cacheOwner } from "../../cache/CacheKey"
import { queryPlan } from "../../query/Load"
import { revalidating, timedLoad } from "../../query/Timing"
import { runLoader } from "../../route/Route"
import type { StoreShape } from "../../store/Store"
import type { Found } from "../screen/State"
import { dataKeyOf } from "./Addresses"
import { dataCodecOf, queryAt } from "./Queries"
import type { KeyRead } from "./Shapes"

/** Select the producer once. The rest of the router handles one shape, whether
 * a query owns this entry or the address supplies its identity and lifetime. */
export const planAt = (store: StoreShape, owner: Found, url: URL, formData: Option.Option<FormData>): KeyRead => {
  const { route, params, search } = owner
  const key = dataKeyOf(owner, url)
  const keyError = Result.getFailure(owner.prepared)
  return Option.match(queryAt(owner), {
    onSome: (query): KeyRead => ({
      owner,
      keyError,
      ...queryPlan(key, query.source.definition, query.tags, query.fetch, store.knows),
    }),
    onNone: (): KeyRead => {
      const schema = dataCodecOf(owner)
      const timed = timedLoad(key, { mode: route.freshness, ownMillis: route.staleMillis, query: Option.none() })
      return {
        owner,
        key,
        keyError,
        staleMillis: route.staleMillis,
        tags: (data) => route.tagsOf(params, data, search),
        freshness: timed.freshness,
        // A route can share a value in memory without sharing its failures
        // or opting that value into persistent storage.
        claim: Option.match(schema, {
          onNone: () => Effect.void,
          onSome: (codec) => store.claim(key, codec.ast, codec),
        }),
        evidence: {
          [cacheOwner]: Option.match(schema, { onNone: () => route.descriptor, onSome: (codec) => codec.ast }),
          [cacheFailureOwner]: route.descriptor,
        },
        checkFailure: Effect.fail,
        load: (signal, force) =>
          timed.attempt((respond) =>
            runLoader(owner.prepared, {
              params,
              search,
              url,
              signal,
              respond,
              formData: Option.getOrNull(formData),
              cache: revalidating(force || store.knows(key)),
            }),
          ),
      }
    },
  })
}
