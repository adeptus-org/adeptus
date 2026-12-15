import { Cause, Context, Effect, Option, Result } from "effect"
import { entryKey } from "../../query/Key"
import { queryTiming, revalidating, timedLoad } from "../../query/Timing"
import { LoadDefect, ResourceNotAQuery } from "../../errors"
import type { Resource } from "../../route/Route"
import { isRouteQuery } from "../../query/RouteQuery"
import type { AnyRouteQuery } from "../../query/RouteQuery"
import { fromPorts } from "../../store/Store"
import type { Codec } from "../../store/Store"
import { dataKeyOf, resourceKeyOf } from "../reads/Addresses"
import { queryTags } from "../reads/Queries"
import { ReadContract, type KeyRead } from "../reads/Shapes"
import type { Found } from "../screen/State"
import * as Wiring from "../../effect/Wiring"

/** What a resource is read with: a key's read, of the query it is. */
export interface ResourceRead extends KeyRead {
  readonly asked: AnyRouteQuery
  readonly codec: Codec
}

/** How each resource of a route is read: the key its query's arguments name, and its
 * query's timing, schema and fetcher. */
export interface ResourceReads {
  readonly resourceRead: (found: Found, url: URL, name: string, resource: Resource) => Effect.Effect<ResourceRead>
  /** The same, its key added to `keys` (retained) before it is claimed. */
  readonly retainedRead: (
    found: Found,
    url: URL,
    name: string,
    resource: Resource,
    keys: Set<string>,
  ) => Effect.Effect<ResourceRead>
}

export const make = /*#__PURE__*/ Effect.fnUntraced(function* () {
  const store = yield* fromPorts
  const prepare = Effect.fnUntraced(function* (
    owner: Found,
    url: URL,
    name: string,
    resource: Resource,
    retained: Option.Option<Set<string>>,
  ) {
    // Only queries: what the types say (`Route.query`), and the app's bug otherwise.
    const asked = yield* Option.match(Option.liftPredicate(resource, isRouteQuery), {
      onNone: () => Effect.die(new ResourceNotAQuery({ routeId: owner.route.id, resource: name })),
      onSome: (asked) => Effect.succeed(asked),
    })
    const query = asked.source.definition
    const encodedKey = yield* Effect.result(entryKey(query, asked.args))
    const key = Result.getOrElse(encodedKey, () => resourceKeyOf(dataKeyOf(owner, url), name))
    // Retention must precede claim, which can suspend and allow eviction.
    const valid = Result.getSuccess(encodedKey)
    if (Option.isSome(valid)) {
      if (Option.isSome(retained)) retained.value.add(valid.value)
      yield* store.claim(valid.value, query.success.ast, query.success)
    }
    const timed = timedLoad(key, queryTiming(query))
    const read: ResourceRead = {
      owner,
      key,
      keyError: Option.map(
        Result.getFailure(encodedKey),
        (failure) => new LoadDefect({ routeId: owner.route.id, cause: Cause.die(failure) }),
      ),
      staleMillis: query.staleMillis,
      contract: ReadContract.Query({ definition: query }),
      codec: query.success,
      asked,
      tags: () => queryTags(asked),
      freshness: timed.freshness,
      // A forced read (a refresh after an action) asks the HTTP cache to check with the
      // server, as one of a key a cache remembers does.
      load: (signal, force) =>
        timed.attempt((respond) => asked.fetch({ signal, cache: revalidating(force || store.knows(key)), respond })),
    }
    return read
  })
  return ResourceReading.of({
    resourceRead: (found, url, name, resource) => prepare(found, url, name, resource, Option.none()),
    retainedRead: (found, url, name, resource, keys) => prepare(found, url, name, resource, Option.some(keys)),
  })
})

/** How a resource of a mounted match is read. */
export class ResourceReading
  extends /*#__PURE__*/ Context.Service<ResourceReading, ResourceReads>()("adeptus/router/ResourceReading") {}

export const piece = /*#__PURE__*/ Wiring.piece(ResourceReading, make())
