import { Array as Arr, Context, Effect, Layer, Option, Scope } from "effect"
import * as Query from "../../query/Query"
import type * as Freshness from "../../cache/Freshness"
import { fromPorts } from "../../store/Store"
import { cacheFailureOwner, cacheOwner } from "../../cache/CacheKey"
import type { CacheRead, Codec, Lifetime } from "../../store/Store"
import { runLoader } from "../../route/Route"
import { isDecoded } from "../../route/Route"
import type { Chain, GuardedRoute } from "../../route/Route"
import type { AnyRouteQuery } from "../../query/RouteQuery"
import { dataKeyOf } from "./Addresses"
import { asLoadError } from "../screen/Failures"
import { owned } from "../session/Generations"
import type { Generation } from "../session/Generations"
import type { RouteId } from "../../Ids"
import type { LoadDefect } from "../../errors"
import type { Found, LoadErrorData } from "../screen/State"

// What a route's address reads, and how it is read through the store: the one cache.

/** What a query's entry answers to besides its key: the query, and its own tags. */
export const queryTags = (asked: AnyRouteQuery): ReadonlyArray<string> =>
  [Query.tagOf(asked.source.definition.name), ...asked.tags()]

/** The query an address of a route reads, if the route reads one. */
export const queryAt = (found: Found, url: URL) => found.route.queryOf(found.params, url, found.search)
/** The contract for the value, including ordinary routes that opt into sharing a memory key. */
export const dataCodecOf = (found: Found, url: URL): Option.Option<Codec> =>
  Option.orElse(Option.map(queryAt(found, url), (asked) => asked.source.definition.success), () => Option.fromUndefinedOr(found.route.dataSchema))
/** Query values may also be kept in the Store backing this router. */
export const storageCodecOf = (found: Found, url: URL): Option.Option<Codec> =>
  Option.map(queryAt(found, url), (asked) => asked.source.definition.success)
/** A history entry can restore the value only where the route opted into snapshots. */
export const persistedCodecOf = (found: Found, url: URL): Option.Option<Codec> =>
  Option.filter(storageCodecOf(found, url), () => found.route.persists)

/** What a key is read with: its load, its timing, its schema and its tags. */
export interface KeyRead {
  readonly owner: Found
  readonly key: string
  readonly keyError: Option.Option<LoadDefect>
  readonly staleMillis: number
  /** The load, with an abort signal for it, and whether the read forces it past what
   * any cache holds (an HTTP cache too: `cache: "no-cache"`). */
  readonly load: (signal: AbortSignal, force: boolean) => Effect.Effect<unknown, unknown, unknown>
  /** Keeps the value in the store's storage too, encoded with it. */
  readonly schema: Option.Option<Codec>
  readonly failure?: Query.Metadata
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
  /** Whether its response lets anybody keep it. */
  readonly storable: boolean
  readonly version?: string | undefined
  /** The time its answer had left as it was read, at `at`. */
  readonly lifetime: Lifetime
  readonly at: number
  /** The keys its answer was built from. */
  readonly builtFrom: ReadonlyArray<string>
  /** Query keys observed by this revision of a one-shot read. */
  readonly inputs?: ReadonlyArray<string>
}

/** Reads a route's data and its resources' keys through the store, each load with its
 * level's services and the guarded scopes it borrows held until it ends. */
export const make = Effect.fnUntraced(function*<Services>(deps: {
  readonly generation: () => Generation
  readonly servicesFor: (at: Found) => Context.Context<Services>
  readonly branchesOf: (at: GuardedRoute) => ReadonlyArray<Scope.Closeable>
  readonly borrow: (leases: ReadonlyArray<Scope.Closeable>) => Effect.Effect<void, never, Scope.Scope>
}) {
  const store = yield* fromPorts
  const { generation, servicesFor, branchesOf, borrow } = deps
  /** Reads a key through the store, with the loader's services and an abort
   * signal for it, and its failures as the route's typed load errors. */
  const readKey = (read: KeyRead, force: boolean): ReturnType<typeof readMade> => Option.match(read.keyError, {
    onSome: Effect.fail,
    onNone: () => readMade(read, force),
  })
  const readMade = (read: KeyRead, force: boolean) => {
    const found = read.owner
    const owner = generation()
    // In a scope of its own, closed when the load ends: what the loader acquires is
    // released then, not when the router stops, and its signal is aborted with it.
    // The loader or bound resource was selected from this match. The tree requires the
    // application's services and the guard pass adds the remaining ones for this branch.
    const load = (signal: AbortSignal) => read.load(signal, force) as Effect.Effect<unknown, unknown, Services | Scope.Scope>
    const task = Effect.scoped(Effect.flatMap(Effect.abortSignal, load).pipe(Effect.provide(servicesFor(found))))
    const codec = Option.getOrUndefined(read.schema)
    const contract = codec?.ast ?? found.route.descriptor
    // A plain loader's dataSchema validates its shared memory key. Only a query opts its value into storage.
    const claim = !read.failure && codec ? store.claim(read.key, contract, codec) : Effect.void
    return Effect.andThen(claim, store.read(read.key, {
      staleMillis: read.staleMillis,
      force,
      schema: read.failure?.success,
      [cacheOwner]: contract,
      [cacheFailureOwner]: read.failure ? undefined : found.route.descriptor,
      freshness: read.freshness,
      tags: read.tags,
      // A shared Store load may outlive its first reader. Hold the services
      // in the loader fiber itself until its last use.
      load: Arr.match(branchesOf(found), {
        onEmpty: () => task,
        onNonEmpty: (leases) => owned(owner.scope, Effect.scoped(Effect.andThen(borrow(leases), task))),
      }),
    })).pipe(
      Effect.catch((error) => read.failure ? Query.checkedFailure(read.failure, error) : Effect.fail(error)),
      Effect.catchCause(asLoadError(found.route.id)),
    )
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
    const timed = Query.timedLoad(key, Option.match(query, {
      onNone: (): Query.LoadTiming => ({ mode: found.route.freshness, ownMillis: found.route.staleMillis, query: Option.none() }),
      onSome: Query.queryTiming,
    }))
    // A load of data memory has held is a revalidation.
    const cache = Query.revalidating(force || store.knows(key))
    return readKey({
      owner: found,
      key,
      keyError: found.keyError,
      staleMillis: Option.match(query, { onNone: () => found.route.staleMillis, onSome: (query) => query.staleMillis }),
      // What it reads (a load of its own, or a query built from others): the store
      // hears it, so a later change to one of them makes this old, and it is
      // kept for no longer than they are (`no-store` in one: by nobody).
      load: (signal) =>
        timed.attempt((respond) =>
          found.route[runLoader]({
            params: found.params,
            search: found.search,
            url,
            signal,
            formData: Option.getOrNull(formData),
            cache,
            respond,
          })),
      schema: dataCodecOf(found, url),
      failure: Option.getOrUndefined(query),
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

/** How the engine reads a key or an address through the store: the one piece that runs
 * the app's loaders, with their services, built for this router only. */
export class KeyReads extends Context.Service<KeyReads, {
  readonly readKey: (read: KeyRead, force: boolean) => Effect.Effect<CacheRead, LoadErrorData>
  readonly read: (found: Found, url: URL, formData: Option.Option<FormData>, force: boolean) => Effect.Effect<CacheRead, LoadErrorData>
}>()("effect-router/router/KeyReads") {}

/** Every read through this router's store, with the services its guarded levels gave. */
export const layer = <Services>(deps: Parameters<typeof make<Services>>[0]) => Layer.effect(KeyReads, make(deps))
