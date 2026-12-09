import { Boolean as Bool, Context, Duration, Effect, Fiber, FiberSet, Layer, Match, Option, Predicate, Ref, Schema, Tracer } from "effect"
import { Scope } from "effect"
import { entryKey, keyOf, tagOf } from "./query/Key"
import { Reads, queryTiming, revalidating, shorterLifetime, timedLoad } from "./query/Timing"
export { entryKey, keyOf, tagOf } from "./query/Key"
export * from "./query/Timing"
import * as Freshness from "./Freshness"
import type { FreshnessMode } from "./Route"
import { InvalidQueryArgs, QueryLayerClosed } from "./errors"
import { fromPorts, remainingAt } from "./Store"
import { inputsOfRead } from "./store/Service"
import { cacheOwner } from "./CacheKey"
import { Cache } from "./Cache"
import { Loads } from "./Loads"

export { endpoint } from "./QueryEndpoint"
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
 * A route reads one with `load: ({ params }) => Route.query(ProjectById, { id: params.id })`;
 * any other code with `ProjectById.get({ id })`, and makes it old with `invalidate`.
 */

/** What a fetch is handed besides its arguments, as a route's loader is. */
export interface Fetch {
  /** Aborted when nobody waits for the load any more and the router stops. */
  readonly signal: AbortSignal
  /** For `fetch(url, { cache })`: `no-cache` when the data is loaded again behind what
   * is shown, so the browser's HTTP cache revalidates instead of answering itself. */
  readonly cache: RequestCache
  /** Hands over the response, for a query with `freshness: "http"`: its
   * `Cache-Control` and `Age` decide how long the data is fresh. */
  readonly respond: {
    (response: Response | Headers): void
    /** A remote query may be reused only for the remaining lifetime of its server read. */
    readonly restrict?: (timing: Freshness.Freshness) => void
  }
}

/** A query's fetcher: what its Layer provides. */
export type Fetcher<Args, A, E, R = never> = (args: Args, fetch: Fetch) => Effect.Effect<A, E, R>

/** A schema whose JSON encoding needs no services: what a query's arguments, value
 * and error are, so an entry can be keyed, kept and shipped from a server. */
export type NoServices = Schema.Codec<unknown, unknown, never, never>

/** An `args` option that is a schema, not a record of fields: told apart at run time. */
const isCodec = (args: NoServices | Readonly<Record<PropertyKey, NoServices>>): args is NoServices => Schema.isSchema(args)

/** The arguments schema of an `args` option: the schema, or the struct of its fields. */
export type ArgsSchema<Args> = Args extends Schema.Top ? Args
  : Args extends Schema.Struct.Fields ? Schema.Struct<Args>
  : never

/** What the router reads of any query: its definition, the types erased. */
export interface Metadata<A = unknown, E = unknown> {
  readonly name: string
  readonly args: Schema.Codec<unknown, unknown>
  readonly success: Schema.Codec<A, unknown>
  readonly error: Schema.Codec<E, unknown>
  readonly staleMillis: number
  readonly freshness: FreshnessMode
  /** `wait`: a stale entry is never drawn; its read waits for the load. */
  readonly whenStale: "draw" | "wait"
}

/** A query's public definition retains the input type shared by its codec and tags. */
export interface Definition<Args = unknown, A = unknown, E = unknown> extends Metadata<A, E> {
  readonly args: Schema.Codec<Args, unknown>
  readonly tags: (args: Args) => ReadonlyArray<string>
}

/**
 * What every query is, whichever way it was made: its definition and schemas, its
 * fetcher, the services to acquire it, and those needed to run it. A route reads one with
 * `Route.query`; other code with `get`. `define` makes one whose fetch is its own, its
 * services read from where it is read; `Service` one whose fetcher a Layer provides.
 */
export interface Source<in out Args, in out A, in out E, out Acquire, out Run = Acquire> {
  readonly definition: Definition<Args, A, E>
  readonly args: Schema.Codec<Args, unknown, never, never>
  readonly success: Schema.Codec<A, unknown, never, never>
  readonly error: Schema.Codec<E, unknown, never, never>
  /** Its fetcher, and what running it asks for: the query's Layer, for a `Service`;
   * what its fetch reads, for one made with `define`. */
  readonly fetcher: Effect.Effect<Fetcher<Args, A, E, Run>, never, Acquire>
  /** What the store holds under one entry if it is fresh, or the load of it, once for
   * every reader: never a value past its time. */
  get(args: Args): Effect.Effect<A, E | InvalidQueryArgs, Acquire | Exclude<Run, Scope.Scope> | Cache | Loads>
  /** Makes one entry old, or every entry of the query without arguments: what a
   * screen shows is loaded again at once, the rest before it is drawn next. */
  invalidate(args?: Args): Effect.Effect<void, InvalidQueryArgs, Cache | Loads>
  /** The store key if encoding succeeds synchronously. Use keyOfEffect to
   * wait for an asynchronous encoder or inspect InvalidQueryArgs. */
  keyOf(args: Args): string | null
  keyOfEffect(args: Args): Effect.Effect<string, InvalidQueryArgs>
}

/** A query made with `define`: its fetch its own, `R` what that fetch reads. */
export interface Defined<in out Name extends string, in out Args, in out A, in out E, out R> extends Source<Args, A, E, never, R> {
  readonly name: Name
}

/** The type of a query class, as `Service` makes it. */
export interface Query<in out Self, in out Name extends string, in out Args, in out A, in out E>
  extends Context.ServiceClass<Self, Name, Fetcher<Args, A, E, Cache | Loads | Scope.Scope>>, Source<Args, A, E, Self, Cache | Loads | Scope.Scope>
{
  /** Provides the fetcher, from a function or an Effect that builds one once (and may
   * use services: they are captured as the Layer is built). A query built from others
   * `get`s them in its fetcher: their services are the Layer's, and the store is the
   * router's own, the one each read runs in, never one captured here. */
  toLayer<R = never, LE = never, LR = never>(
    build: Fetcher<Args, A, E> | ((args: Args, fetch: Fetch) => Effect.Effect<A, E, R>) | Effect.Effect<(args: Args, fetch: Fetch) => Effect.Effect<A, E, R>, LE, LR>,
  ): Layer.Layer<Self, LE, Exclude<LR, Scope.Scope> | Exclude<Exclude<R, Cache | Loads>, Scope.Scope>>
}

/** An unbound query may expose its metadata. Supplying arguments needs the concrete source. */
export type Any = Omit<Source<never, unknown, unknown, unknown>, "args" | "definition"> & {
  readonly args: NoServices
  readonly definition: Metadata & { readonly tags: (args: never) => ReadonlyArray<string> }
}


/** A stored fetch continues its reader's trace; a direct, untraced invocation starts its own. */
const inFetchSpan = <A, E, R>(job: Effect.Effect<A, E, R>) =>
  Effect.flatMap(Effect.serviceOption(Tracer.ParentSpan), Option.match({
    onNone: () => Effect.withSpan(job, "Query.fetch"),
    onSome: (span) => Effect.withParentSpan(job, span),
  }))

/** Reads an entry through the store, with a fetcher and what a fetch is handed: what
 * `get` does, and the router for a route that reads a query. */
export const read = <Args, A, E, R>(
  definition: Definition<Args, A, E>,
  args: NoInfer<Args>,
  fetcher: Fetcher<NoInfer<Args>, NoInfer<A>, NoInfer<E>, R>,
  options: {
    readonly force: boolean
    /** get waits for a second read when the first only found a stale candidate. */
    readonly freshOnly?: boolean
    readonly signal?: AbortSignal
    readonly cache?: RequestCache
    /** Whether a load this read starts runs on this read's services (a query made with
     * `define`), which it then lends until the load ends. */
    readonly lends?: boolean
  } = { force: false },
) =>
  Effect.gen(function*() {
    const store = yield* fromPorts
    const key = yield* entryKey(definition, args)
    const reads = yield* Reads
    const timed = timedLoad(key, queryTiming(definition))
    // The reader's services, for a fetch that reads them where it is read (`define`):
    // what the types asked the read for. Without its Scope and its span: the load runs
    // in one of its own, and goes on for the other readers if this one leaves.
    const services = Context.omit(Tracer.ParentSpan)(yield* Effect.context<Exclude<R, Scope.Scope>>())
    // A load this read starts runs with this read's services, which the read's own
    // scope may release (a Layer it was provided). It lends them to the fiber that
    // runs that load: a read that leaves waits for that fiber to end before it goes,
    // its every attempt (one made old in flight starts again in it) and its
    // finalizers included, also when the store has since given the key to another
    // load or the session has moved to another store. What the load uses is released
    // after its last use, and the readers that joined it get its answer. A read that
    // only joined a load lends nothing, and leaves at once.
    // The store tells this read of the fiber as it starts it, before anything can
    // interrupt the read in between.
    const borrowers = new Set<Fiber.Fiber<unknown, unknown>>()
    const got = yield* Effect.onInterrupt(store.read(key, {
      staleMillis: definition.staleMillis,
      force: options.force,
      schema: definition.success,
      [cacheOwner]: definition.success.ast,
      freshness: timed.freshness,
      tags: () => [tagOf(definition.name), ...definition.tags(args)],
      // The fetch's own signal, aborted when the fetch ends or is interrupted. A query
      // built from others (its fetcher `get`s them) is told when they change. Each
      // attempt is timed by its own response: one the store drops and loads again
      // leaves nothing of what it said.
      onLoad: (fiber) => borrowers.add(fiber),
      load: timed.attempt((respond) =>
        Effect.flatMap(Effect.abortSignal, (own) =>
          fetcher(args, {
            signal: AbortSignal.any([own, ...Option.toArray(Option.fromNullishOr(options.signal))]),
            cache: options.cache ?? revalidating(options.force || store.knows(key)),
            respond,
          })).pipe(
          Effect.scoped,
          inFetchSpan,
          Effect.updateContext((own: Context.Context<never>) => Context.merge(services, own)),
        )),
    }).pipe(Effect.catch((error) => checkedFailure(definition, error))), () => Effect.when(Effect.forEach(borrowers, (fiber) => Fiber.await(fiber), { discard: true }), Effect.sync(() => options.lends !== false)))
    // Told to a load that listens: which entry it read, and whether it may be kept.
    if (Option.isSome(reads) && (!options.freshOnly || got.source === "network" || got.source === "cache")) {
      // A legacy adapter may return a value without its revision. Even an
      // equal value can have been rewritten. Watch for future changes using
      // the current stamp, while bounding the parent's reuse window to zero.
      const version = got.version ?? (yield* store.version(key))
      yield* Ref.update(reads.value, (seen) => {
        // A result that used two revisions of a child must retry. Keeping the
        // first revision detects that change when the parent commits.
        const previous = seen.get(key)
        return new Map(seen).set(key, {
          keep: (previous?.keep ?? true) && got.storable,
          stamped: previous?.stamped !== false && got.version !== undefined,
          version: previous?.version ?? version,
          inputs: [...new Set([...(previous?.inputs ?? []), ...inputsOfRead(got)])],
          lifetime: Option.match(Option.fromUndefinedOr(previous), {
            onNone: () => got.lifetime,
            onSome: (previous) => shorterLifetime(remainingAt(previous.lifetime, previous.at, got.at), got.lifetime),
          }),
          at: got.at,
        })
      })
    }
    const data = yield* Schema.decodeUnknownEffect(Schema.toType(definition.success))(got.data).pipe(
      Effect.catch((issue) => Effect.die(new QueryContractMismatch({ query: definition.name, channel: "success", issue: issue.message }))),
    )
    return { ...got, data }
  })

/** A shared cache entry has a different contract than the query that read it. */
export class QueryContractMismatch extends Schema.TaggedError<QueryContractMismatch>()("QueryContractMismatch", {
  query: Schema.String,
  channel: Schema.Literals(["success", "error"]),
  issue: Schema.String,
}) {}

/** A reader may join another producer's load. Only its own declared error can leave this boundary. */
export const checkedFailure = <E>(definition: { readonly name: string; readonly error: Schema.Codec<E, unknown> }, error: unknown) =>
  Schema.decodeUnknownEffect(Schema.toType(definition.error))(error).pipe(
    Effect.catch((issue) => Effect.die(new QueryContractMismatch({ query: definition.name, channel: "error", issue: issue.message }))),
    Effect.flatMap(Effect.fail),
  )

/** The options every query takes, besides how it fetches. */
interface Options<Args, Success, Error> {
  readonly args?: Args
  readonly success: Success
  readonly error?: Error
  readonly staleTime?: Duration.Input
  readonly freshness?: FreshnessMode
  /** What a read does with an entry that is stale but may still be drawn: `draw`
   * it (the default) and load it again behind it, or `wait` for that load first
   * (a price, a permission: data that must not be seen old). */
  readonly whenStale?: "draw" | "wait"
  readonly tags?: (args: ArgsSchema<Args>["Type"]) => ReadonlyArray<string>
}

/** A query's definition, from its options: what every reader of it goes by. */
const definitionOf = <Args extends NoServices | Readonly<Record<PropertyKey, NoServices>>, Success extends NoServices, Error extends NoServices>(
  name: string,
  options: Options<Args, Success, Error>,
): Definition<ArgsSchema<Args>["Type"], Success["Type"], Error["Type"]> => {
  // Schemas that need no services, as the overload's constraint says: read as codecs.
  const args: NoServices = Match.value<NoServices | Readonly<Record<PropertyKey, NoServices>> | undefined>(options.args).pipe(
    Match.when(Match.undefined, (): NoServices => Schema.Struct({})),
    Match.when(isCodec, (codec): NoServices => codec),
    Match.orElse((fields): NoServices => Schema.Struct<Readonly<Record<PropertyKey, NoServices>>>(fields)),
  )
  // A time of its own makes it a source that is not HTTP, unless it says otherwise.
  const staleTime = Option.fromNullishOr(options.staleTime)
  const tags = options.tags ?? (() => [])
  return {
    name,
    args,
    success: options.success,
    error: options.error ?? Schema.Never,
    staleMillis: Option.match(staleTime, { onNone: () => 0, onSome: (time) => Duration.toMillis(time) }),
    freshness: options.freshness ?? Option.match(staleTime, { onNone: (): FreshnessMode => "http", onSome: (): FreshnessMode => "staleTime" }),
    whenStale: options.whenStale ?? "draw",
    tags,
  }
}

/** The public operations keep the acquisition and execution requirements separate. */
const operations = <Args, A, E, Acquire, Run>(
  definition: Definition<Args, A, E>,
  fetcher: Effect.Effect<Fetcher<NoInfer<Args>, NoInfer<A>, NoInfer<E>, Run>, never, Acquire>,
  lends: boolean,
) => ({
  definition,
  args: definition.args,
  success: definition.success,
  error: definition.error,
  fetcher,
  get: Effect.fnUntraced(function*(value: Args) {
    const fetch = yield* fetcher
    const got = yield* read(definition, value, fetch, { force: false, lends, freshOnly: true })
    // Held past its time (or from the storage): a screen draws it and loads behind
    // it, but `get` answers what is fresh, so it waits for that load.
    return yield* Bool.match(got.source === "network" || got.source === "cache", {
      onTrue: () => Effect.succeed(got.data),
      onFalse: () => Effect.map(read(definition, value, fetch, { force: true, lends }), (again) => again.data),
    })
  }),
  invalidate: Effect.fnUntraced(function*(value?: Args) {
    const store = yield* fromPorts
    // Without arguments, every entry of the query: they all answer to its tag.
    const target = yield* Option.match(Option.liftPredicate(value, Predicate.isNotUndefined), {
      onNone: () => Effect.succeed(tagOf(definition.name)),
      onSome: (given) => entryKey(definition, given),
    })
    yield* store.expire([target])
  }),
  keyOfEffect: (value: Args) => entryKey(definition, value),
  keyOf: (value: Args) => keyOf(definition, value),
})

/**
 * A query whose fetch is its own: no Layer to provide, no list of queries to keep. Its
 * fetch reads what it needs (`ProjectApi`) from where it is read: a route's load, a
 * resource, `get`, a server's request, with what a guard gave there. That is what the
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
 * ```ts
 * export const CatalogList = Query.define("demo/CatalogList", {
 *   args: { q: Schema.String },
 *   success: Schema.Array(ProjectCard),
 *   error: CatalogUnavailable,
 *   staleTime: "10 seconds",
 *   fetch: ({ q }) => Effect.flatMap(ProjectApi, (api) => api.list(q)),
 * })
 * ```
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
  ...operations(definitionOf(name, options), Effect.succeed(options.fetch), true),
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
 * too, it applies only when the response says nothing. `tags` names what else an
 * entry answers to, for an action's `invalidates`.
 */
export const Service = <Self>() =>
<
  const Name extends string,
  const Args extends NoServices | Readonly<Record<PropertyKey, NoServices>> = {},
  Success extends NoServices = never,
  Error extends NoServices = typeof Schema.Never,
>(
  name: Name,
  options: {
    readonly args?: Args
    readonly success: Success
    readonly error?: Error
    readonly staleTime?: Duration.Input
    readonly freshness?: FreshnessMode
    /** What a read does with an entry that is stale but may still be drawn: `draw`
     * it (the default) and load it again behind it, or `wait` for that load first
     * (a price, a permission: data that must not be seen old). */
    readonly whenStale?: "draw" | "wait"
    readonly tags?: (args: ArgsSchema<Args>["Type"]) => ReadonlyArray<string>
  },
): Query<Self, Name, ArgsSchema<Args>["Type"], Success["Type"], Error["Type"]> => {
  const definition = definitionOf(name, options)
  type ArgsType = ArgsSchema<Args>["Type"]
  type Bound = Fetcher<ArgsType, Success["Type"], Error["Type"], Cache | Loads | Scope.Scope>
  const Base = Context.Service<Self, Bound>()(name)
  // Its fetcher is its Layer's, which awaits the fetches under way before it releases
  // what it acquired: a read lends nothing.
  const ops = operations(definition, Effect.service(Base), false)
  class QueryClass extends Base {
    static readonly definition = definition
    static readonly args = definition.args
    static readonly success = definition.success
    static readonly error = definition.error
    static toLayer<R, LE, LR>(
      build: Fetcher<ArgsType, Success["Type"], Error["Type"], R> | Effect.Effect<Fetcher<ArgsType, Success["Type"], Error["Type"], R>, LE, LR>,
    ) {
      return Layer.effect(
        Base,
        Effect.gen(function*() {
          // The services the fetcher needs, captured as the Layer is built.
          // Without the Scope and the span of the Layer's build: a fetch runs in its
          // caller's.
          const captured = Context.omit(Tracer.ParentSpan)(Context.omit(Scope.Scope)(yield* Effect.context<Exclude<R, Cache | Loads>>()))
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
            const fetching = Effect.gen(function*() {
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
                    Effect.onInterrupt(Fiber.join(fiber), () => Fiber.interrupt(fiber)))),
                Match.tag("Closed", () => Effect.die(new QueryLayerClosed({ query: name }))),
                Match.exhaustive,
              )
            )
          }
        }),
      )
    }
    static readonly fetcher = ops.fetcher
    static readonly get = ops.get
    static readonly invalidate = ops.invalidate
    static readonly keyOfEffect = ops.keyOfEffect
    static readonly keyOf = ops.keyOf
  }
  // The class made from the definition, typed by it.
  return QueryClass
}
