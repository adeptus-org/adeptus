import { Boolean as Bool, Effect, Option, Result } from "effect"
import type { CacheKey } from "../store/Store"
import { key as schemaKey, routeKey } from "../cache/CacheKey"
import { AsyncQueryKey, QueryKeyDefect } from "../errors"
import type { InvalidQueryArgs } from "../errors"
import * as Query from "../query/Query"
import { synchronousResult } from "../effect/synchronous"
import type { Values } from "./Schemas"
import type { Queries } from "./Queries"
import type { CacheKeyError } from "./Shapes"
import type { ErasedSpec } from "./Spec"

// The key of a route's data at an address: its query's entry, its own `key`, or else the
// address it was loaded at; and the store's key, typed by the schema it is kept with.

/** The address a route itself matched, as a key. */
export const addressKey = (id: string) => (url: URL): string => `${id}:${url.pathname}${url.search}`

interface Address {
  readonly params: Values
  readonly search?: Values
  readonly url: URL
}

export const make = (deps: {
  readonly spec: Pick<ErasedSpec, "id" | "key" | "dataSchema">
  readonly queries: Pick<Queries, "describe" | "queryAt" | "prepared">
  /** The descriptor that owns a key it names itself. */
  readonly owner: () => object
}) => {
  const { spec, queries } = deps
  const atAddress = addressKey(spec.id)

  const ownName = (params: Values, url: URL, search: Values, unkeyed: (url: URL) => string): string =>
    Option.match(Option.fromUndefinedOr(spec.key), {
      onSome: (key) => key({ params, search, url }),
      onNone: () => unkeyed(url),
    })

  /** The key of its data at an address: its query's entry, its own `key`, or else
   * `unkeyed`, the address as the route took it. */
  const keyWith = (unkeyed: (url: URL) => string) => (params: Values, url: URL, search: Values = {}): string =>
    Option.match(queries.queryAt(params, url, search), {
      // Its entry's key, as it was prepared or worked out now; the address, if its
      // arguments name no entry.
      onSome: (query) =>
        Option.match(queries.prepared(query), {
          onSome: Result.getOrElse(() => atAddress(url)),
          onNone: () => Query.keyOf(query.source.definition, query.args) ?? atAddress(url),
        }),
      onNone: () => ownName(params, url, search, unkeyed),
    })

  /** A key it names itself, kept with its `dataSchema` or owned by the descriptor. */
  const ownKey = (name: string): CacheKey<unknown> =>
    Option.match(Option.fromUndefinedOr(spec.dataSchema), {
      onSome: (schema) => schemaKey(name, schema),
      onNone: () => routeKey(name, deps.owner()),
    })

  /** The store's key of a match, typed by its query's schema or the route's own. */
  const matchedKey = (name: string, params: Values, url: URL, search: Values): CacheKey<unknown> =>
    Option.match(queries.queryAt(params, url, search), {
      onNone: () => ownKey(name),
      onSome: (query) => schemaKey(name, query.source.definition.success),
    })

  /** A caller supplies the decoded inputs independently. Only a mounted match owns a
   * stable params/search pair and can reuse its prepared query. */
  const cacheKeyEffect = ({ params, search = {}, url }: Address): Effect.Effect<CacheKey<unknown>, InvalidQueryArgs> =>
    Effect.suspend(() =>
      Option.match(queries.describe(params, url, search), {
        onNone: () => Effect.succeed(ownKey(ownName(params, url, search, atAddress))),
        onSome: (query) => Effect.map(Query.entryKey(query.source.definition, query.args), (name) => schemaKey(name, query.source.definition.success)),
      })
    )

  const cacheKeyResult = (address: Address): Result.Result<CacheKey<unknown>, CacheKeyError> =>
    synchronousResult(cacheKeyEffect(address), (cause, asynchronous) =>
      Bool.match(asynchronous, {
        onTrue: () => new AsyncQueryKey({ routeId: spec.id }),
        onFalse: () => new QueryKeyDefect({ routeId: spec.id, cause }),
      }))

  return { keyWith, matchedKey, cacheKeyEffect, cacheKeyResult }
}
