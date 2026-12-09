import { Array as Arr, Context, Effect, Option, Scope } from "effect"
import * as Query from "../Query"
import type * as Freshness from "../Freshness"
import { Store } from "../Store"
import type { CacheRead, Codec } from "../Store"
import { runLoader } from "../Route"
import { isDecoded } from "../Route"
import type { Chain, GuardedRoute, LoadContext } from "../Route"
import type { AnyRouteQuery } from "../RouteQuery"
import { unsafeCoerce } from "../coerce"
import { dataKeyOf } from "./Addresses"
import { asLoadError } from "./Failures"
import { owned } from "./Generations"
import type { Generation } from "./Generations"
import type { RouteId } from "../Ids"
import type { Found, LoadErrorData } from "./State"

// What a route's address reads, and how it is read through the store: the one cache.

/** What a query's entry answers to besides its key: the query, and its own tags. */
export const queryTags = (asked: AnyRouteQuery): ReadonlyArray<string> =>
  [Query.tagOf(asked.source.definition.name), ...asked.source.definition.tags(asked.args)]

/** The query an address of a route reads, if the route reads one. */
export const queryAt = (found: Found, url: URL) => found.route.queryOf(found.params, url, found.search)
/** The schema a route's data is kept with: its query's, if it reads one. */
export const dataCodecOf = (found: Found, url: URL): Option.Option<Codec> =>
  Option.map(queryAt(found, url), (asked) => asked.source.definition.success)
/** The same, for a route that keeps what it shows across reloads. */
export const persistedCodecOf = (found: Found, url: URL): Option.Option<Codec> =>
  Option.filter(dataCodecOf(found, url), () => found.route.persists)

/** What a key is read with: its load, its timing, its schema and its tags. */
export interface KeyRead<Services> {
  readonly key: string
  readonly staleMillis: number
  readonly load: (signal: AbortSignal) => Effect.Effect<unknown, unknown, Services>
  /** Keeps the value in the store's storage too, encoded with it. */
  readonly schema: Option.Option<Codec>
  readonly freshness: () => Option.Option<Freshness.Freshness>
  readonly tags: (data: unknown) => ReadonlyArray<string>
}

/** The read a level of a Ready screen was drawn with: its key, its value, and whether
 * anybody may keep it (false for a `no-store` answer). */
export interface LevelRead {
  readonly routeId: RouteId
  readonly key: string
  readonly data: unknown
  readonly keep: boolean
}

/** Reads a route's data and its resources' keys through the store, each load with its
 * level's services and the guarded scopes it borrows held until it ends. */
export const make = Effect.fnUntraced(function*<Services>(deps: {
  readonly generation: () => Generation
  readonly servicesFor: (at: Found) => Context.Context<Services>
  readonly branchesOf: (at: GuardedRoute) => ReadonlyArray<Scope.Closeable>
  readonly borrow: (leases: ReadonlyArray<Scope.Closeable>) => Effect.Effect<void, never, Scope.Scope>
}) {
  const store = yield* Store
  const { generation, servicesFor, branchesOf, borrow } = deps
  /** Reads a key through the store, with the loader's services and an abort
   * signal for it, and its failures as the route's typed load errors. */
  const readKey = (found: Found, read: KeyRead<Services>, force: boolean) => {
    const owner = generation()
    // In a scope of its own, closed when the load ends: what the loader acquires is
    // released then, not when the router stops, and its signal is aborted with it.
    const task = Effect.scoped(
      Effect.flatMap(Effect.abortSignal, read.load).pipe(Effect.provide(servicesFor(found))),
    )
    return store.read(read.key, {
      staleMillis: read.staleMillis,
      force,
      schema: Option.getOrUndefined(read.schema),
      freshness: read.freshness,
      tags: read.tags,
      // A shared Store load may outlive its first reader. Hold the services
      // in the loader fiber itself until its last use.
      load: Arr.match(branchesOf(found), {
        onEmpty: () => task,
        onNonEmpty: (leases) => owned(owner.scope, Effect.scoped(Effect.andThen(borrow(leases), task))),
      }),
    }).pipe(Effect.catchCause(asLoadError(found.route.id)))
  }

  const read = (found: Found, url: URL, formData: Option.Option<FormData>, force: boolean): Effect.Effect<CacheRead, LoadErrorData> => {
    // A route that reads a query reads its entry as any data, with the query's timing,
    // tags and schema: the store is the one cache.
    const asked = queryAt(found, url)
    const query = Option.map(asked, (asked) => asked.source.definition)
    const key = dataKeyOf(found, url)
    // Each load timed by itself: by what its response says (for a route that goes by
    // HTTP) and by what the queries it read allow, if it read any. A query's entry
    // is timed as its query reads it (`whenStale`).
    const timed = Query.timedLoad(store, key, Option.match(query, {
      onNone: (): Query.LoadTiming => ({ mode: found.route.freshness, ownMillis: found.route.staleMillis, query: Option.none() }),
      onSome: Query.queryTiming,
    }))
    // A load of data memory has held is a revalidation.
    const cache = Query.revalidating(force || store.knows(key))
    return readKey(found, {
      key,
      staleMillis: Option.match(query, { onNone: () => found.route.staleMillis, onSome: (query) => query.staleMillis }),
      // What it reads (a load of its own, or a query built from others): the store
      // hears it, so a later change to one of them makes this old, and it is
      // kept for no longer than they are (`no-store` in one: by nobody).
      load: (signal) =>
        timed.attempt((respond) =>
          // The route's own services, erased by `AnyRoute`: the tree's, which the app provides.
          unsafeCoerce<(context: LoadContext) => Effect.Effect<unknown, unknown, Services>>(found.route[runLoader])({
            params: found.params,
            search: found.search,
            url,
            signal,
            formData: Option.getOrNull(formData),
            cache,
            respond,
          })),
      schema: Option.map(query, (query) => query.success),
      freshness: timed.freshness,
      // What the data answers to besides its key, for an action's `invalidates`. A
      // query's entries answer to the query (`invalidate()`) and to its own tags.
      tags: (data) =>
        Option.match(asked, {
          onNone: () => found.route.tagsOf(found.params, data, found.search),
          onSome: queryTags,
        }),
    }, force).pipe(Effect.withSpan("Router.load", { attributes: { route: found.route.id, key, force } }))
  }
  return { readKey, read }
})

/** The levels of a chain that load, outermost first: none if its page's address does not decode. */
export const branchOf = (chain: Chain): Option.Option<ReadonlyArray<Found>> =>
  Option.map(Option.liftPredicate(chain.page, isDecoded), (page) => [...chain.layouts, page])

export type Loads<Services> = Effect.Success<ReturnType<typeof make<Services>>>
