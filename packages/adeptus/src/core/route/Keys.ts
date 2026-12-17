import { Array as Arr, Boolean as Bool, Effect, Match, Option, Order, Result } from "effect"
import { DataKey, type RouteId } from "../Ids"
import type { CacheKey } from "../store/Store"
import { key as schemaKey, routeKey } from "../cache/CacheKey"
import { AsyncQueryKey, QueryKeyDefect, ReservedDataKey } from "../errors"
import type { InvalidQueryArgs } from "../errors"
import { entryKey, familyPrefix } from "../query/Key"
import { synchronousResult } from "../effect/synchronous"
import type { MountPoint } from "./Mount"
import type { SearchSchema, Values } from "./Schemas"
import type { Source } from "./Queries"
import type { CacheKeyError } from "./Shapes"
import { repeatedFields } from "./Search"
import type { Options as LoaderOptions } from "./Loader"

// The key of a route's data at an address: its query's entry, its own `key`, or else the
// address it was loaded at; and the store's key, typed by the schema it is kept with.

/** The search fields a key reads: their names, and those written as lists. */
interface Declared {
  readonly names: ReadonlySet<string>
  readonly repeated: ReadonlySet<string>
}

/** The search of an address as a key sees it: the fields the route declares, in order
 * of name, each once (the first, as the decoder reads it) or, for a list, every value
 * in the order given. A tracking parameter or another order of names is the same data.
 * A route that declares none keeps the whole search: its load may read the URL itself. */
const searchOf =
  ({ names, repeated }: Declared) =>
  (url: URL): string => {
    if (names.size === 0) return url.search
    const fields = Arr.dedupeWith(
      [...url.searchParams].filter(([name]) => names.has(name)),
      ([a], [b]) => a === b && !repeated.has(a),
    )
    // A stable sort: a list's values keep their order.
    const kept = new URLSearchParams(
      Arr.sort(
        fields,
        Order.mapInput(Order.String, ([name]: readonly [string, string]) => name),
      ),
    )
    return kept.size === 0 ? "" : `?${kept}`
  }

/** The search fields of these schemas. */
const fieldsOf = (schemas: ReadonlyArray<SearchSchema>): Declared => ({
  names: new Set(schemas.flatMap((schema) => Object.keys(schema.fields))),
  repeated: repeatedFields(schemas),
})

/** Data names share one space, each kind behind its own prefix, so none can be taken
 * for another: query entries (`query:`) and families (`query-family:`), a `Query.tag`
 * (`tag:`) and a route's data at the address it matched (`route:`). A key a route
 * names itself is the app's own name, kept as written so the app can address it, and
 * may start with none of them. Whatever an app calls a route or a query, no name of one
 * kind is ever a name of another. */
const addressSpace = "route:"
const reservedSpaces = ["query:", familyPrefix, "tag:", addressSpace] as const

/** A key a route names itself: refused, as the app's mistake, when it would be read as
 * a query's entry, a tag or another route's address. */
export const ownDataKey = (routeId: RouteId, name: string): DataKey => {
  const taken = reservedSpaces.find((space) => name.startsWith(space))
  if (taken !== undefined) throw new ReservedDataKey({ routeId, key: name, space: taken })
  return DataKey.make(name)
}

/** The address a route matched, or the prefix of it a layout owns, as a key. */
export const addressDataKey = (id: RouteId, address: string): DataKey => DataKey.make(`${addressSpace}${id}:${address}`)

/** The address a route itself matched, as a key. */
const addressKey = (id: RouteId, declared: Declared) => {
  const search = searchOf(declared)
  return (url: URL) => addressDataKey(id, `${url.pathname}${search(url)}`)
}

interface Address {
  readonly params: Values
  readonly search?: Values
  readonly url: URL
}

export const make = (deps: {
  readonly loader: LoaderOptions | undefined
  readonly success: LoaderOptions["success"]
  readonly search: SearchSchema | undefined
  readonly source: Source
  /** The descriptor that owns a key it names itself. */
  readonly owner: () => object
}) => {
  const { loader, source } = deps

  const ownName = (id: RouteId, params: Values, url: URL, search: Values, unkeyed: (url: URL) => DataKey): DataKey =>
    Option.match(Option.fromUndefinedOr(loader?.key), {
      onSome: (key) => ownDataKey(id, key.call(loader?.receiver, { params, search, url })),
      onNone: () => unkeyed(url),
    })

  const keyWith = (id: RouteId, unkeyed: (url: URL) => DataKey) => (params: Values, url: URL, search: Values) =>
    ownName(id, params, url, search, unkeyed)

  /** A key it names itself, kept with its success codec or owned by the descriptor. */
  const ownKey = (name: DataKey): CacheKey<unknown> =>
    Option.match(Option.fromUndefinedOr(deps.success), {
      onSome: (schema) => schemaKey(name, schema),
      onNone: () => routeKey(name, deps.owner()),
    })

  // Only a named descriptor knows its key before a tree has mounted it.
  const direct = (id: RouteId) => {
    const atAddress = addressKey(id, fieldsOf(Arr.fromNullishOr(deps.search)))
    /** Direct callers supply the decoded inputs independently of any match. */
    const cacheKeyEffect = ({
      params,
      search = {},
      url,
    }: Address): Effect.Effect<CacheKey<unknown>, InvalidQueryArgs> =>
      Effect.suspend(() =>
        Match.valueTags(source, {
          Empty: () => Effect.succeed(ownKey(atAddress(url))),
          Effect: () => Effect.succeed(ownKey(ownName(id, params, url, search, atAddress))),
          Query: ({ query }) => {
            const asked = query({ params, search, url })
            return Effect.map(entryKey(asked.source.definition, asked.args), (name) =>
              schemaKey(name, asked.source.definition.success),
            )
          },
        }),
      )

    const cacheKeyResult = (address: Address): Result.Result<CacheKey<unknown>, CacheKeyError> =>
      synchronousResult(cacheKeyEffect(address), (cause, asynchronous) =>
        Bool.match(asynchronous, {
          onTrue: () => new AsyncQueryKey({ routeId: id }),
          onFalse: () => new QueryKeyDefect({ routeId: id, cause }),
        }),
      )

    return {
      cacheKeyEffect,
      cacheKeyResult,
      cacheKey: (address: Address) => Result.getOrThrow(cacheKeyResult(address)),
    }
  }

  // The mounted prefix belongs to a layout. Navigating between children
  // or changing a page's search must not produce a new layout entry.
  const forMount = ({ id, path, role, search }: MountPoint) => {
    const segments = Bool.match(path === "/", { onTrue: () => 1, onFalse: () => path.split("/").length })
    const atPrefix = (url: URL) => addressDataKey(id, url.pathname.split("/").slice(0, segments).join("/") || "/")
    return keyWith(
      id,
      Bool.match(role === "Page", { onTrue: () => addressKey(id, fieldsOf(search)), onFalse: () => atPrefix }),
    )
  }

  return { forMount, direct }
}
