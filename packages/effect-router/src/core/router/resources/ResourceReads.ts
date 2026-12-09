import { Cause, Context, Effect, Layer, Option, Result } from "effect"
import * as Query from "../../query/Query"
import { LoadDefect, ResourceNotAQuery } from "../../errors"
import type { Resource } from "../../route/Route"
import { isRouteQuery } from "../../query/RouteQuery"
import type { AnyRouteQuery } from "../../query/RouteQuery"
import { fromPorts } from "../../store/Store"
import type { Codec } from "../../store/Store"
import { dataKeyOf, resourceKeyOf } from "../reads/Addresses"
import { queryTags } from "../reads/Queries"
import type { KeyRead } from "../reads/Shapes"
import type { Found } from "../screen/State"

/** What a resource is read with: a key's read, of the query it is. */
export interface ResourceRead extends KeyRead {
  readonly asked: AnyRouteQuery
  readonly codec: Codec
}


/** How each resource of a route is read: the key its query's arguments name, and its
 * query's timing, schema and fetcher. */
export const make = Effect.fnUntraced(function*() {
  const store = yield* fromPorts
  const resourceRead = Effect.fnUntraced(function*(owner: Found, url: URL, name: string, resource: Resource, retained?: Set<string>) {
    // Only queries: what the types say (`Route.query`), and the app's bug otherwise.
    const asked = yield* Option.match(Option.liftPredicate(resource, isRouteQuery), {
      onNone: () => Effect.die(new ResourceNotAQuery({ routeId: owner.route.id, resource: name })),
      onSome: (asked) => Effect.succeed(asked),
    })
    const query = asked.source.definition
    const encodedKey = yield* Effect.result(Query.entryKey(query, asked.args))
    const key = Result.getOrElse(encodedKey, () => resourceKeyOf(dataKeyOf(owner, url), name))
    if (Result.isSuccess(encodedKey)) {
      retained?.add(key)
      yield* store.claim(key, query.success.ast, query.success)
    }
    const timed = Query.timedLoad(key, Query.queryTiming(query))
    const read: ResourceRead = {
      owner,
      key,
      keyError: Option.map(Result.getFailure(encodedKey), (failure) => new LoadDefect({ routeId: owner.route.id, cause: Cause.die(failure) })),
      staleMillis: query.staleMillis,
      schema: Option.some(query.success),
      codec: query.success,
      failure: query,
      asked,
      tags: () => queryTags(asked),
      freshness: timed.freshness,
      // A forced read (a refresh after an action) asks the HTTP cache to check with the
      // server, as one of a key a cache remembers does.
      load: (signal, force) => timed.attempt((respond) =>
        asked.fetch({ signal, cache: Query.revalidating(force || store.knows(key)), respond })),
    }
    return read
  })
  return resourceRead
})

export type ResourceReads = Effect.Success<ReturnType<typeof make>>

/** How a resource of a mounted match is read. */
export class ResourceReading extends Context.Service<ResourceReading, { readonly resourceRead: ResourceReads }>()("effect-router/router/ResourceReading") {}

export const layer = Layer.effect(ResourceReading, Effect.map(make(), (resourceRead) => ({ resourceRead })))
