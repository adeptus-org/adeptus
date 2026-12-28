/**
 * The router's own queries: data loaded by its arguments and shared, kept in the
 * router's store. `define` makes one whose fetch is its own, `Service` one whose
 * fetcher a Layer provides, and `endpoint` serves one over HTTP.
 *
 * @since 0.1.0
 * @category Data
 */

import { argumentCodec } from "./Arguments"
import {
  Boolean as Bool,
  Context,
  Duration,
  Effect,
  Fiber,
  FiberSet,
  Layer,
  Match,
  Option,
  Schema,
  Tracer,
} from "effect"
import { Scope } from "effect"
import { constTrue } from "effect/Function"
import { checkErrorStatus } from "../ErrorStatus"
import { entryKey, keyOf, tagOf } from "./Key"
import { fresh, fromLayer, fromReader, inFetchSpan, readEntry, type ReadOwner } from "./Read"
export { QueryTag, tag } from "./Tag"
export type { ParameterizedTag } from "./Tag"
export { fromHttpApi, withFetchOptions } from "./HttpClient"
import { withGroups, type QueryTag } from "./Tag"
import type { FreshnessMode } from "../cache/Freshness"
import type { ArgsSchema, Defined, Definition, Fetch, Fetcher, NoServices, Placeholder, Query } from "./Types"
export type {
  Any,
  ArgsSchema,
  Defined,
  Definition,
  Fetch,
  Fetcher,
  Metadata,
  NoServices,
  Placeholder,
  PlaceholderPeek,
  Query,
  Source,
} from "./Types"
import { QueryLayerClosed } from "../errors"
import { fromPorts } from "../store/Store"
import { Cache } from "../cache/CachePort"
import { Loads } from "../loads/Loads"

export { client, endpoint, TransportError } from "./QueryEndpoint"
export type { Endpoint } from "./QueryEndpoint"

/**
 * A query: data loaded by its arguments and shared, the router's own. It has the
 * shape of `effect/ui`'s `Query.Service` (a class with a name, `args`, `success` and
 * `error` schemas, and a fetcher given with `toLayer`), and its data lives in the
 * router's `Store`: one cache, one freshness, one load shared by every reader, with
 * what the store does besides (HTTP freshness, storage across tabs, versions for the
 * history entry's snapshots).
 *
 * ```ts
 * class ProjectById extends Query.Service<ProjectById>()("demo/ProjectById", {
 *   args: { id: ProjectId },
 *   success: Project,
 *   error: ProjectFailure,
 *   staleTime: "20 seconds",
 * }) {
 *   static readonly layer = this.toLayer(Effect.map(ProjectApi, (api) => ({ id }) => api.find(id)))
 * }
 * ```
 *
 * A route reads one with `query: ({ params }) => Route.query(ProjectById, { id: params.id })`;
 * any other code with `ProjectById.get({ id })`, and makes it old with `invalidate`.
 */

/** The options every query takes, besides how it fetches. */
interface Options<Args, Success extends NoServices, Error> {
  readonly args?: Args
  readonly success: Success
  /** What a read fails with. Its `httpApiStatus` annotation (400 to 599) is the HTTP
   * status of a document or query endpoint that meets it; without one, 422. */
  readonly error?: Error
  readonly staleTime?: Duration.Input
  readonly freshness?: FreshnessMode
  /** What a read does with an entry that is stale but may still be drawn: `draw`
   * it (the default) and load it again behind it, or `wait` for that load first
   * (a price, a permission: data that must not be seen old). When the answer a server
   * drew the page with has expired as the browser starts, the server's page stays on
   * screen until the read ends, and no view starts from the expired answer. */
  readonly whenStale?: "draw" | "wait"
  readonly tags?: (args: ArgsSchema<Args>["Type"]) => ReadonlyArray<QueryTag>
  /** Optional client-only projection from already-cached queries while `fetch` confirms in the background.
   * Never runs during SSR, never enters the cache, and transitions to `Failed` if `fetch` fails. */
  readonly placeholder?: Placeholder<ArgsSchema<Args>["Type"], Success["Type"]>
}

/** A query's definition, from its options: what every reader of it goes by. */
const definitionOf = <
  Args extends NoServices | Readonly<Record<PropertyKey, NoServices>>,
  Success extends NoServices,
  Error extends NoServices,
>(
  api: "Query.define" | "Query.Service",
  name: string,
  options: Options<Args, Success, Error>,
): Definition<ArgsSchema<Args>["Type"], Success["Type"], Error["Type"]> => {
  const error = options.error ?? Schema.Never
  checkErrorStatus(error, api, name)
  const args = argumentCodec(options.args)
  // A time of its own makes it a source that is not HTTP, unless it says otherwise.
  const staleTime = Option.fromNullishOr(options.staleTime)
  const tags = withGroups(options.tags ?? (() => []))
  return {
    name,
    args,
    success: options.success,
    error,
    staleMillis: Option.match(staleTime, { onNone: () => 0, onSome: (time) => Duration.toMillis(time) }),
    freshness:
      options.freshness ??
      Option.match(staleTime, { onNone: (): FreshnessMode => "http", onSome: (): FreshnessMode => "staleTime" }),
    whenStale: options.whenStale ?? "draw",
    tags,
    ...(options.placeholder !== undefined ? { placeholder: options.placeholder } : {}),
  }
}

/** Expires names for a live feed: at once when nothing reads them, else after the
 * answer under way reaches its readers. */
const refresh = (names: ReadonlyArray<string>): Effect.Effect<void, never, Cache | Loads> =>
  Effect.flatMap(Effect.all([Cache, Loads]), ([cache, loads]) => loads.current().hints.refresh(names, cache))

/** The public operations keep the acquisition and execution requirements separate. */
const operations = <Args, A, E, Acquire, Run>(
  definition: Definition<Args, A, E>,
  fetcher: Effect.Effect<Fetcher<NoInfer<Args>, NoInfer<A>, NoInfer<E>, Run>, never, Acquire>,
  owner: ReadOwner,
) => ({
  definition,
  args: definition.args,
  success: definition.success,
  error: definition.error,
  fetcher,
  get: Effect.fnUntraced(function* (value: Args) {
    const fetch = yield* fetcher
    const got = yield* readEntry(definition, value, fetch, { force: false, owner, accepts: fresh })
    // Held past its time (or from the storage): a screen draws it and loads behind
    // it, but `get` answers what is fresh, so it waits for that load.
    return yield* Bool.match(fresh(got.source), {
      onTrue: () => Effect.succeed(got.data),
      onFalse: () =>
        Effect.map(
          readEntry(definition, value, fetch, { force: true, owner, accepts: constTrue }),
          (again) => again.data,
        ),
    })
  }),
  invalidate: Effect.fnUntraced(function* (value: Args) {
    const key = yield* entryKey(definition, value)
    yield* (yield* fromPorts).expire([key])
  }),
  invalidateAll: Effect.flatMap(fromPorts, (store) => store.expire([tagOf(definition.name)])),
  refresh: (value: Args) => Effect.flatMap(entryKey(definition, value), (key) => refresh([key])),
  refreshAll: refresh([tagOf(definition.name)]),
  keyOfEffect: (value: Args) => entryKey(definition, value),
  keyOf: (value: Args) => keyOf(definition, value),
})

/**
 * A query whose fetch is its own: no Layer to provide, no list of queries to keep. Its
 * fetch reads what it needs (`ProjectApi`) from where it is read: a route's load, a
 * resource, `get`, a server's request, with the services of that level. That is what the
 * routes that read it, and `get`, ask the app for, beside the store. `args` is a
 * fields record (or any schema), none when left out; `success` is required; `error`
 * defaults to `Schema.Never`. The fetch's arguments are typed by `args`, and what it
 * gives and fails with must be `success` and `error`.
 *
 * Its data lives in the router's store, under its name and its arguments encoded: two
 * queries with one name are one cache. How long an entry may be reused, `tags` and
 * `whenStale` are as `Service` says. A fetcher a Layer must own (one that acquires a
 * connection, say, released when the Layer closes, after the fetches under way) is a
 * `Service`.
 *
 * The read that starts a fetch lends it its services; the reads that come while it
 * runs share it. A read that is interrupted (`Effect.timeout`, a race, a request that
 * ends) ends the fetch if no other read waits for it, and returns once its finalizers
 * have run. If others wait, the fetch goes on for them, and the interrupted read waits
 * for it to end before its services are released. A read that only joined leaves at once.
 *
 * @example
 * ```ts
 * import { Query } from "@adeptus/core"
 * import { Effect, Schema } from "effect"
 *
 * export const CatalogList = Query.define("demo/CatalogList", {
 *   args: { q: Schema.String },
 *   success: Schema.Array(Schema.String),
 *   staleTime: "10 seconds",
 *   fetch: ({ q }) => Effect.succeed(["Atlas", "Calima"].filter((name) => name.includes(q))),
 * })
 * ```
 *
 * @since 0.1.0
 * @category Data
 */
export const define = <
  const Name extends string,
  const Args extends NoServices | Readonly<Record<PropertyKey, NoServices>> = {},
  Success extends NoServices = never,
  Error extends NoServices = typeof Schema.Never,
  R = never,
>(
  name: Name,
  options: Options<Args, Success, Error> & {
    /** Loads one entry: what it is handed besides its arguments is a route loader's. */
    readonly fetch: (args: ArgsSchema<Args>["Type"], fetch: Fetch) => Effect.Effect<Success["Type"], Error["Type"], R>
  },
): Defined<Name, ArgsSchema<Args>["Type"], Success["Type"], Error["Type"], R> => ({
  name,
  ...operations(definitionOf("Query.define", name, options), Effect.succeed(options.fetch), fromReader),
})

/**
 * Defines a query class. `args` is a fields record (or any schema), none when left
 * out; `success` is required; `error` defaults to `Schema.Never`.
 *
 * How long an entry may be reused: without `staleTime`, what the response the
 * fetcher hands to `respond` says (`Cache-Control`: `max-age`, `no-cache` with an
 * `ETag`, `no-store`), and when it says nothing, not at all: each read asks the
 * fetcher, and the browser's HTTP cache answers by its own rules. A `staleTime` is
 * for a source that is not HTTP (IndexedDB, a computation); with `freshness: "http"`
 * too, it applies only when the response says nothing. This differs from a route's
 * own `load`, fresh for 30 seconds unless it says otherwise: a query's source is
 * usually HTTP, which says how long its answer lasts. `tags` names what else an entry
 * answers to, for an action's `invalidates`; `placeholder`, what to draw from other
 * entries while it loads, as `define` takes it.
 *
 * @example
 * ```ts
 * import { Query } from "@adeptus/core"
 * import { Effect, Schema } from "effect"
 *
 * export class ProjectById extends Query.Service<ProjectById>()("demo/ProjectById", {
 *   args: { id: Schema.String },
 *   success: Schema.Struct({ id: Schema.String, name: Schema.String }),
 *   staleTime: "20 seconds",
 * }) {
 *   static readonly layer = this.toLayer(({ id }) => Effect.succeed({ id, name: "Atlas" }))
 * }
 * ```
 *
 * @since 0.1.0
 * @category Data
 */
export const Service =
  <Self>() =>
  <
    const Name extends string,
    const Args extends NoServices | Readonly<Record<PropertyKey, NoServices>> = {},
    Success extends NoServices = never,
    Error extends NoServices = typeof Schema.Never,
  >(
    name: Name,
    options: Options<Args, Success, Error>,
  ): Query<Self, Name, ArgsSchema<Args>["Type"], Success["Type"], Error["Type"]> => {
    const definition = definitionOf("Query.Service", name, options)
    type ArgsType = ArgsSchema<Args>["Type"]
    type Bound = Fetcher<ArgsType, Success["Type"], Error["Type"], Cache | Loads | Scope.Scope>
    const Base = Context.Service<Self, Bound>()(name)
    // Its fetcher is its Layer's, which awaits the fetches under way before it releases
    // what it acquired: a read lends nothing.
    const ops = operations(definition, Effect.service(Base), fromLayer)
    class QueryClass extends Base {
      static readonly definition = definition
      static readonly args = definition.args
      static readonly success = definition.success
      static readonly error = definition.error
      static toLayer<R, LE, LR>(
        build:
          | Fetcher<ArgsType, Success["Type"], Error["Type"], R>
          | Effect.Effect<Fetcher<ArgsType, Success["Type"], Error["Type"], R>, LE, LR>,
      ) {
        return Layer.effect(
          Base,
          Effect.gen(function* () {
            // The services the fetcher needs, captured as the Layer is built.
            // Without the Scope and the span of the Layer's build: a fetch runs in its
            // caller's.
            const captured = Context.omit(Tracer.ParentSpan)(
              Context.omit(Scope.Scope)(yield* Effect.context<Exclude<R, Cache | Loads>>()),
            )
            // A fetcher, or an Effect that builds one once.
            const made = yield* Match.value(build).pipe(
              Match.when(Effect.isEffect, (building) => building),
              Match.orElse((fetcher) => Effect.succeed(fetcher)),
            )
            // The fetches of this Layer's fetcher, held after what it acquired so that
            // they close first: a Layer that closes interrupts and awaits those in
            // flight before it releases what they use. A reader that leaves while the
            // Layer lives does not: the store's load goes on for the others. A fetcher
            // used once its Layer has closed is a defect of the app's: it would run over
            // what was released.
            const running = yield* FiberSet.make<unknown, unknown>()
            return (args: ArgsType, fetch: Fetch) => {
              // A fetch runs with the services of the fiber that runs it before those
              // captured: a branch that gives its own (a region, a language) is read as
              // the branch says. What the fetcher took as it was built stays its own.
              const fetching = Effect.gen(function* () {
                // Resolve the read's own cache, loads and scope before merging in application services.
                const cache = yield* Cache
                const loads = yield* Loads
                const scope = yield* Scope.Scope
                return yield* made(args, fetch).pipe(
                  Effect.provide(Context.make(Cache, cache).pipe(Context.add(Loads, loads))),
                  Scope.provide(scope),
                  inFetchSpan,
                  Effect.updateContext((own: Context.Context<never>) => Context.merge(captured, own)),
                )
              })
              return Effect.suspend(() =>
                Match.value(running.state).pipe(
                  Match.tag("Open", () =>
                    Effect.flatMap(FiberSet.run(running, fetching), (fiber) =>
                      Effect.onInterrupt(Fiber.join(fiber), () => Fiber.interrupt(fiber)),
                    ),
                  ),
                  Match.tag("Closed", () => Effect.die(new QueryLayerClosed({ query: name }))),
                  Match.exhaustive,
                ),
              )
            }
          }),
        )
      }
      static readonly fetcher = ops.fetcher
      static readonly get = ops.get
      static readonly invalidate = ops.invalidate
      static readonly invalidateAll = ops.invalidateAll
      static readonly refresh = ops.refresh
      static readonly refreshAll = ops.refreshAll
      static readonly keyOfEffect = ops.keyOfEffect
      static readonly keyOf = ops.keyOf
    }
    // The class made from the definition, typed by it.
    return QueryClass
  }
