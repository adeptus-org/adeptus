import { Effect, Option, Result } from "effect"
import * as Query from "../Query"
import { ResourceNotAQuery } from "../errors"
import type { Resource } from "../Route"
import { isRouteQuery } from "../RouteQuery"
import type { AnyRouteQuery } from "../RouteQuery"
import { Store } from "../Store"
import type { Codec } from "../Store"
import { unsafeCoerce } from "../coerce"
import { dataKeyOf, resourceKeyOf } from "./Addresses"
import { queryTags } from "./Loads"
import type { KeyRead } from "./Loads"
import type { Found } from "./State"

/** What a resource is read with: a key's read, of the query it is. */
export interface ResourceRead<Services> extends KeyRead<Services> {
  readonly asked: AnyRouteQuery
  readonly codec: Codec
}


/** How each resource of a route is read: the key its query's arguments name, and its
 * query's timing, schema and fetcher. */
export const make = Effect.fnUntraced(function*<Services>() {
  const store = yield* Store
  const resourceRead = Effect.fnUntraced(function*(owner: Found, url: URL, name: string, resource: Resource) {
    // Only queries: what the types say (`Route.query`), and the app's bug otherwise.
    const asked = yield* Option.match(Option.liftPredicate(resource, isRouteQuery), {
      onNone: () => Effect.die(new ResourceNotAQuery({ routeId: owner.route.id, resource: name })),
      onSome: (asked) => Effect.succeed(asked),
    })
    const query = asked.source.definition
    const encodedKey = yield* Effect.result(Query.entryKey(query, asked.args))
    const key = Result.getOrElse(encodedKey, () => resourceKeyOf(dataKeyOf(owner, url), name))
    const timed = Query.timedLoad(store, key, Query.queryTiming(query))
    const read: ResourceRead<Services> = {
      key,
      staleMillis: query.staleMillis,
      schema: Option.some(query.success),
      codec: query.success,
      asked,
      tags: () => queryTags(asked),
      freshness: timed.freshness,
      load: (signal) =>
        Effect.gen(function*() {
          // Arguments that do not encode name no entry: nothing is loaded for them.
          yield* Effect.orDie(Effect.fromResult(encodedKey))
          const fetcher = yield* unsafeCoerce<Effect.Effect<Query.Fetcher<unknown, unknown, unknown>, never, Services>>(asked.source.fetcher)
          // A query built from others: told when they change, as any read of it is.
          return yield* timed.attempt((respond) =>
            fetcher(asked.args, { signal, cache: Query.revalidating(store.knows(key)), respond }))
        }),
    }
    return read
  })
  return resourceRead
})
