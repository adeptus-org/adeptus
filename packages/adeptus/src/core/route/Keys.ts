import { Boolean as Bool, Effect, Match, Option, Result } from "effect"
import { DataKey, type RouteId } from "../Ids"
import type { CacheKey } from "../store/Store"
import { key as schemaKey, routeKey } from "../cache/CacheKey"
import { AsyncQueryKey, QueryKeyDefect } from "../errors"
import type { InvalidQueryArgs } from "../errors"
import * as Query from "../query/Query"
import { synchronousResult } from "../effect/synchronous"
import type { MountPoint } from "./Mount"
import type { Values } from "./Schemas"
import type { Source } from "./Queries"
import type { CacheKeyError } from "./Shapes"
import type { ErasedSpec } from "./Spec"

// The key of a route's data at an address: its query's entry, its own `key`, or else the
// address it was loaded at; and the store's key, typed by the schema it is kept with.

/** The address a route itself matched, as a key. */
const addressKey = (id: RouteId) => (url: URL) => DataKey.make(`${id}:${url.pathname}${url.search}`)

interface Address {
  readonly params: Values
  readonly search?: Values
  readonly url: URL
}

export const make = (deps: {
  readonly spec: Pick<ErasedSpec, "key" | "dataSchema">
  readonly source: Source
  /** The descriptor that owns a key it names itself. */
  readonly owner: () => object
}) => {
  const { spec, source } = deps

  const ownName = (params: Values, url: URL, search: Values, unkeyed: (url: URL) => DataKey): DataKey =>
    Option.match(Option.fromUndefinedOr(spec.key), {
      onSome: (key) => DataKey.make(key({ params, search, url })),
      onNone: () => unkeyed(url),
    })

  const keyWith = (unkeyed: (url: URL) => DataKey) => (params: Values, url: URL, search: Values) =>
    ownName(params, url, search, unkeyed)

  /** A key it names itself, kept with its `dataSchema` or owned by the descriptor. */
  const ownKey = (name: DataKey): CacheKey<unknown> =>
    Option.match(Option.fromUndefinedOr(spec.dataSchema), {
      onSome: (schema) => schemaKey(name, schema),
      onNone: () => routeKey(name, deps.owner()),
    })

  // Only a named descriptor knows its key before a tree has mounted it.
  const direct = (id: RouteId) => {
    const atAddress = addressKey(id)
    /** Direct callers supply the decoded inputs independently of any match. */
    const cacheKeyEffect = ({ params, search = {}, url }: Address): Effect.Effect<CacheKey<unknown>, InvalidQueryArgs> =>
      Effect.suspend(() => Match.valueTags(source, {
        Effect: () => Effect.succeed(ownKey(ownName(params, url, search, atAddress))),
        Query: ({ query }) => {
          const asked = query({ params, search, url })
          return Effect.map(Query.entryKey(asked.source.definition, asked.args), (name) => schemaKey(name, asked.source.definition.success))
        },
      }))

    const cacheKeyResult = (address: Address): Result.Result<CacheKey<unknown>, CacheKeyError> =>
      synchronousResult(cacheKeyEffect(address), (cause, asynchronous) =>
        Bool.match(asynchronous, {
          onTrue: () => new AsyncQueryKey({ routeId: id }),
          onFalse: () => new QueryKeyDefect({ routeId: id, cause }),
        }))

    return { cacheKeyEffect, cacheKeyResult, cacheKey: (address: Address) => Result.getOrThrow(cacheKeyResult(address)) }
  }

  // The mounted prefix belongs to a layout. Navigating between children
  // or changing a page's search must not produce a new layout entry.
  const forMount = ({ id, path, role }: MountPoint) => {
    const segments = Bool.match(path === "/", { onTrue: () => 1, onFalse: () => path.split("/").length })
    const atPrefix = (url: URL) => DataKey.make(`${id}:${url.pathname.split("/").slice(0, segments).join("/") || "/"}`)
    return keyWith(Bool.match(role === "Page", { onTrue: () => addressKey(id), onFalse: () => atPrefix }))
  }

  return { forMount, direct }
}
