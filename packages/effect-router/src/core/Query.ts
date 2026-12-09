import { Array as Arr, Boolean as Bool, Context, Duration, Effect, Exit, Fiber, FiberSet, Layer, Match, MutableRef, Option, Order, Predicate, Ref, Schema } from "effect"
import type { Scope } from "effect"
import { unsafeCoerce } from "./coerce"
import { appServices } from "./services"
import { synchronousExit } from "./synchronous"
import * as Freshness from "./Freshness"
import type { FreshnessMode } from "./Route"
import { InvalidQueryArgs, QueryLayerClosed } from "./errors"
import { Store } from "./Store"
import type { StoreShape } from "./Store"

/**
 * A query: data loaded by its arguments and shared, the router's own. It has the
 * shape of `effect/ui`'s `Query.Service` (a class with a name, `args`, `success` and
 * `error` schemas, and a fetcher given with `toLayer`), and its data lives in the
 * router's `Store`: one cache, one freshness, one load shared by every reader, with
 * what the store does besides (HTTP freshness, storage across tabs, versions for the
 * history entry's snapshots, optimistic changes that never count twice).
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
  readonly respond: (response: Response | Headers) => void
}

/** A query's fetcher: what its Layer provides. */
export type Fetcher<Args, A, E> = (args: Args, fetch: Fetch) => Effect.Effect<A, E>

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
export interface Definition {
  readonly name: string
  readonly args: Schema.Codec<unknown, unknown>
  readonly success: Schema.Codec<unknown, unknown>
  readonly error: Schema.Codec<unknown, unknown>
  readonly staleMillis: number
  readonly freshness: FreshnessMode
  /** `wait`: a stale entry is never drawn; its read waits for the load. */
  readonly whenStale: "draw" | "wait"
  readonly tags: (args: unknown) => ReadonlyArray<string>
}

/**
 * What every query is, whichever way it was made: its definition and schemas, its
 * fetcher, and what reading it asks of the app (`R`). A route reads one with
 * `Route.query`; other code with `get`. `define` makes one whose fetch is its own, its
 * services read from where it is read; `Service` one whose fetcher a Layer provides.
 */
export interface Source<in out Args, in out A, in out E, out R> {
  readonly definition: Definition
  readonly args: Schema.Codec<Args, unknown, never, never>
  readonly success: Schema.Codec<A, unknown, never, never>
  readonly error: Schema.Codec<E, unknown, never, never>
  /** Its fetcher, and what running it asks for: the query's Layer, for a `Service`;
   * what its fetch reads, for one made with `define`. */
  readonly fetcher: Effect.Effect<(args: Args, fetch: Fetch) => Effect.Effect<A, E, R>, never, R>
  /** What the store holds under one entry if it is fresh, or the load of it, once for
   * every reader: never a value past its time. */
  get(args: Args): Effect.Effect<A, E | InvalidQueryArgs, R | Store>
  /** Makes one entry old, or every entry of the query without arguments: what a
   * screen shows is loaded again at once, the rest before it is drawn next. */
  invalidate(args?: Args): Effect.Effect<void, InvalidQueryArgs, Store>
  /** The store key if encoding succeeds synchronously. Use keyOfEffect to
   * wait for an asynchronous encoder or inspect InvalidQueryArgs. */
  keyOf(args: Args): string | null
  keyOfEffect(args: Args): Effect.Effect<string, InvalidQueryArgs>
}

/** A query made with `define`: its fetch its own, `R` what that fetch reads. */
export interface Defined<in out Name extends string, in out Args, in out A, in out E, out R> extends Source<Args, A, E, R> {
  readonly name: Name
}

/** The type of a query class, as `Service` makes it. */
export interface Query<in out Self, in out Name extends string, in out Args, in out A, in out E>
  extends Context.ServiceClass<Self, Name, Fetcher<Args, A, E>>, Source<Args, A, E, Self>
{
  /** Provides the fetcher, from a function or an Effect that builds one once (and may
   * use services: they are captured as the Layer is built). A query built from others
   * `get`s them in its fetcher: their services are the Layer's, and the store is the
   * router's own, the one each read runs in, never one captured here. */
  toLayer<R = never, LE = never, LR = never>(
    build: Fetcher<Args, A, E> | ((args: Args, fetch: Fetch) => Effect.Effect<A, E, R>) | Effect.Effect<(args: Args, fetch: Fetch) => Effect.Effect<A, E, R>, LE, LR>,
  ): Layer.Layer<Self, LE, Exclude<LR, Scope.Scope> | Exclude<R, Store | Scope.Scope>>
}

/** Any query, its types erased: what a route holds. */
export type Any = Source<unknown, unknown, unknown, unknown>


/**
 * JSON with its object keys sorted, `undefined` properties dropped and `-0` kept
 * apart from `0`: `{ a, b }` and `{ b, a }` are one entry. None for a value JSON
 * cannot carry, which an args schema's JSON codec never gives.
 */
const canonical: (u: unknown) => Option.Option<string> = (u) =>
  Match.value(u).pipe(
    Match.when(Match.null, () => Option.some("null")),
    Match.when(Match.boolean, (flag) => Option.some(String(flag))),
    Match.when(Match.string, (text) => Option.some(JSON.stringify(text))),
    Match.when(Match.number, canonicalNumber),
    Match.when(isArray, (items) => Option.map(Option.all(items.map(canonical)), (parts) => `[${parts.join(",")}]`)),
    Match.when(isPlainObject, (object) =>
      Option.map(
        Option.all(
          Arr.sort(Object.entries(object).filter(([, value]) => value !== undefined), byName)
            .map(([name, value]) => Option.map(canonical(value), (text) => `${JSON.stringify(name)}:${text}`)),
        ),
        (parts) => `{${parts.join(",")}}`,
      )),
    Match.orElse(() => Option.none()),
  )

const isArray = (u: unknown): u is ReadonlyArray<unknown> => Array.isArray(u)
/** An object written as one (`{}`): JSON carries no other. */
const isPlainObject = (u: unknown): u is Readonly<Record<string, unknown>> =>
  Predicate.isObject(u) && [Object.prototype, null].includes(Object.getPrototypeOf(u))
const byName: Order.Order<readonly [string, unknown]> = Order.mapInput(Order.String, ([name]) => name)
/** A number JSON can carry, with `-0` kept apart from `0`. */
const canonicalNumber = (n: number): Option.Option<string> =>
  Option.map(Option.liftPredicate(n, Number.isFinite), (finite) =>
    Bool.match(Object.is(finite, -0), { onTrue: () => "-0", onFalse: () => String(finite) }))

/** The tag every entry of a query answers to, for `invalidate()` and an action's `invalidates`. */
export const tagOf = (name: string) => `query:${name}`

/** An entry's key: the query's name and its arguments, encoded with their JSON codec
 * and written canonically. What every reader of an entry uses, a route or `get`. Fails
 * with `InvalidQueryArgs` when they do not encode: they name no entry, and nothing
 * may fall back to another (the query's own tag would be every entry of it). */
export const entryKey = (definition: Definition, args: unknown): Effect.Effect<string, InvalidQueryArgs> =>
  Schema.encodeUnknownEffect(Schema.toCodecJson(definition.args))(args).pipe(
    Effect.mapError((error) => new InvalidQueryArgs({ query: definition.name, issue: error.message })),
    Effect.flatMap((encoded) =>
      Option.match(canonical(encoded), {
        onNone: () => Effect.fail(new InvalidQueryArgs({ query: definition.name, issue: "not JSON" })),
        onSome: (text) => Effect.succeed(`${tagOf(definition.name)}:${text}`),
      })
    ),
  )

/** The synchronous adapter returns null if the arguments are invalid or encoding
 * suspends. entryKey exposes the full effectful contract. */
export const keyOf = (definition: Definition, args: unknown): string | null =>
  Exit.match(synchronousExit(entryKey(definition, args)), { onSuccess: (key): string | null => key, onFailure: () => null })

/** An entry's timing as its query reads it: what the response said (or its
 * `staleTime`), never drawn stale when the query waits (`whenStale: "wait"`). */
export const timingOf = (definition: Definition, said: Option.Option<Freshness.Freshness>): Option.Option<Freshness.Freshness> =>
  whenStale[definition.whenStale](said)

/** A response that says nothing of its timing, for a query that waits: kept, and
 * fresh for the query's own time. */
const unsaid: Freshness.Freshness = { freshFor: null, staleFor: 0, keep: true }

const whenStale: { readonly [W in Definition["whenStale"]]: (said: Option.Option<Freshness.Freshness>) => Option.Option<Freshness.Freshness> } = {
  draw: (said) => said,
  wait: (said) => Option.some({ ...Option.getOrElse(said, () => unsaid), staleFor: 0 }),
}

/**
 * What times the loads of an entry: how it goes (`http`, or by its own time), its own
 * time, and its query when it is a query's entry (its timing is then read as the
 * query says: `whenStale`).
 */
export interface LoadTiming {
  readonly mode: FreshnessMode
  readonly ownMillis: number
  readonly query: Option.Option<Definition>
}

/** A query's entry is timed as its query says. */
export const queryTiming = (definition: Definition): LoadTiming => ({
  mode: definition.freshness,
  ownMillis: ownMillisOf(definition),
  query: Option.some(definition),
})

/**
 * The loads of one read of the store, timed: the one way a read is timed, a route's,
 * a resource's or `get`'s.
 *
 * The store may make a load more than once (its key was made old in flight). Each
 * `attempt` is heard by itself: what its response says (handed to the `respond` it is
 * given, for a source that goes by HTTP) and what the entries it reads allow
 * (`tracking`). `freshness` is what the store asks as it commits an answer: the
 * timing of the attempt that brought it. What an attempt the store dropped said of
 * its timing is never the next one's, whenever it says it.
 */
export interface TimedLoad {
  readonly attempt: <A, E, R>(run: (respond: Fetch["respond"]) => Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
  readonly freshness: () => Option.Option<Freshness.Freshness>
}

/** What one attempt heard of how long its entry lasts. */
interface Hearing {
  /** What its response said. */
  readonly said: MutableRef.MutableRef<Option.Option<Freshness.Freshness>>
  /** What the entries it read allow (`tracking`'s `bound`). */
  readonly bound: MutableRef.MutableRef<Option.Option<Freshness.Freshness>>
}

const hearing = (): Hearing => ({
  said: MutableRef.make(Option.none<Freshness.Freshness>()),
  bound: MutableRef.make(Option.none<Freshness.Freshness>()),
})

/** The loads of one read of `key`, each attempt heard by itself. */
export const timedLoad = (store: StoreShape, key: string, timing: LoadTiming): TimedLoad => {
  const latest = MutableRef.make(hearing())
  return {
    attempt: (run) =>
      Effect.suspend(() => {
        // Heard by itself: an attempt writes what it hears where only it does.
        const mine = hearing()
        MutableRef.set(latest, mine)
        const respond: Fetch["respond"] = (response) => {
          MutableRef.set(mine.said, Option.filter(Freshness.fromResponse(response), () => timing.mode === "http"))
        }
        return Effect.map(tracking(store, key, timing.ownMillis, run(respond)), ({ bound, data }) => {
          MutableRef.set(mine.bound, bound)
          return data
        })
      }),
    freshness: () => {
      const heard = MutableRef.get(latest)
      const said = MutableRef.get(heard.said)
      return Freshness.combined(
        Option.match(timing.query, { onNone: () => said, onSome: (definition) => timingOf(definition, said) }),
        MutableRef.get(heard.bound),
      )
    },
  }
}

/** Where the entries a load reads are told, when someone listens: a server's render
 * ships a load's output for no longer than the shortest of what it read. */
export const Reads = Context.Reference<Option.Option<Ref.Ref<ReadonlyMap<string, Read>>>>("effect-router/QueryReads", {
  defaultValue: () => Option.none(),
})

/** What a load read of one entry: whether it may be kept, and its version then. */
export interface Read {
  readonly keep: boolean
  readonly version: string
}

/** How long what was built from these reads may be reused: no longer than its own
 * time or than any entry it read, and not at all past one `no-store`. */
export const boundByReads = (store: StoreShape, read: ReadonlyMap<string, Read>, ownMillis: number): Effect.Effect<Option.Option<Freshness.Freshness>> =>
  Effect.map(
    Effect.forEach([...read.keys()], (key) => Effect.map(store.lifetime(key), Option.getOrElse(() => spent))),
    (lifetimes) => bound([...read.values()], lifetimes, ownMillis),
  )

/** What an entry read has left once memory may no longer reuse it (`must-revalidate`
 * at `max-age=0`, or no longer held): nothing, and so neither has what was built from it. */
const spent = { freshFor: 0, usableFor: 0 }

/** Read from one entry that may not be kept: neither is what was built from it. */
const notKept: Freshness.Freshness = { freshFor: 0, staleFor: 0, keep: false }

/** The bound of what was built from these reads, by the time each entry read has
 * left: none when it read nothing. */
const bound = (
  reads: ReadonlyArray<Read>,
  lifetimes: ReadonlyArray<{ readonly freshFor: number; readonly usableFor: number | null }>,
  ownMillis: number,
): Option.Option<Freshness.Freshness> =>
  Option.map(Option.liftPredicate(reads, Arr.isReadonlyArrayNonEmpty), (some) => {
    const fresh = Math.min(ownMillis, ...lifetimes.map((lifetime) => lifetime.freshFor))
    const usable = Math.min(Number.POSITIVE_INFINITY, ...Arr.getSomes(lifetimes.map((lifetime) => Option.fromNullishOr(lifetime.usableFor))))
    return Bool.match(some.every(({ keep }) => keep), {
      onFalse: () => notKept,
      onTrue: (): Freshness.Freshness => ({ freshFor: fresh, staleFor: Math.max(0, usable - fresh), keep: true }),
    })
  })

/**
 * Runs the load of a key noting what it reads (each `get`, through `read`): the
 * store hears what the key was built from, so a later change to one of them makes it
 * old, and its timing is bounded by theirs. `ownMillis`: its own time, if it has one.
 */
export const tracking = <A, E, R>(store: StoreShape, key: string, ownMillis: number, run: Effect.Effect<A, E, R>) =>
  Effect.gen(function*() {
    // Built from nothing while it loads: its own reads' writes are no news to it.
    yield* store.dependOn(key, new Map())
    const reads = yield* Ref.make<ReadonlyMap<string, Read>>(new Map())
    const data = yield* Effect.provideService(run, Reads, Option.some(reads))
    const read = yield* Ref.get(reads)
    yield* store.dependOn(key, new Map([...read].map(([dep, { version }]) => [dep, version])))
    return { data, bound: yield* boundByReads(store, read, ownMillis), keys: new Set(read.keys()) }
  })

/** How a fetch asks the browser's HTTP cache: to check with the server when the data
 * is loaded again (memory has held it, or the read forces it), to answer by its own
 * rules otherwise. */
export const revalidating = (again: boolean): RequestCache =>
  Bool.match(again, { onTrue: (): RequestCache => "no-cache", onFalse: (): RequestCache => "default" })

/** A query's own time: its `staleTime`; none past what it reads when it has none. */
export const ownMillisOf = (definition: Definition): number => ownMillis[definition.freshness](definition)

const ownMillis: { readonly [M in FreshnessMode]: (definition: Definition) => number } = {
  staleTime: (definition) => definition.staleMillis,
  http: () => Number.POSITIVE_INFINITY,
}

/** Reads an entry through the store, with a fetcher and what a fetch is handed: what
 * `get` does, and the router for a route that reads a query. */
export const read = (
  definition: Definition,
  args: unknown,
  fetcher: (args: unknown, fetch: Fetch) => Effect.Effect<unknown, unknown, unknown>,
  options: {
    readonly force: boolean
    readonly signal?: AbortSignal
    readonly cache?: RequestCache
    /** Whether a load this read starts runs on this read's services (a query made with
     * `define`), which it then lends until the load ends. */
    readonly lends?: boolean
  } = { force: false },
) =>
  Effect.gen(function*() {
    const store = yield* Store
    const key = yield* entryKey(definition, args)
    const reads = yield* Reads
    const timed = timedLoad(store, key, queryTiming(definition))
    // The reader's services, for a fetch that reads them where it is read (`define`):
    // what the types asked the read for. Without its Scope and its span: the load runs
    // in one of its own, and goes on for the other readers if this one leaves.
    const services = appServices(yield* Effect.context<never>())
    // What the load gives it itself (its scope, who listens to its reads) comes first.
    const withServices = (effect: Effect.Effect<unknown, unknown, unknown>) =>
      unsafeCoerce<Effect.Effect<unknown, unknown, never>>(Effect.updateContext(effect, (own: Context.Context<unknown>) => Context.merge(services, own)))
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
      freshness: timed.freshness,
      tags: () => [tagOf(definition.name), ...definition.tags(args)],
      // The fetch's own signal, aborted when the fetch ends or is interrupted. A query
      // built from others (its fetcher `get`s them) is told when they change. Each
      // attempt is timed by its own response: one the store drops and loads again
      // leaves nothing of what it said.
      onLoad: (fiber) => borrowers.add(fiber),
      load: timed.attempt((respond) =>
        Effect.scoped(Effect.flatMap(Effect.abortSignal, (own) =>
          withServices(fetcher(args, {
            signal: AbortSignal.any([own, ...Option.toArray(Option.fromNullishOr(options.signal))]),
            cache: options.cache ?? revalidating(options.force || store.knows(key)),
            respond,
          }))))),
    }), () => Effect.when(Effect.forEach(borrowers, (fiber) => Fiber.await(fiber), { discard: true }), Effect.sync(() => options.lends === true)))
    // Told to a load that listens: which entry it read, and whether it may be kept.
    yield* Effect.forEach(Option.toArray(reads), (listening) =>
      Effect.flatMap(store.version(key), (version) =>
        Ref.update(listening, (seen) => new Map([...seen, [key, { keep: (seen.get(key)?.keep ?? true) && got.keep, version }]]))), { discard: true })
    return got
  })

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
): Definition => {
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
    tags: (value) => tags(unsafeCoerce<ArgsSchema<Args>["Type"]>(value)),
  }
}

/** A query's fetcher as every reader runs it, its types erased. */
type AnyFetcher = (args: unknown, fetch: Fetch) => Effect.Effect<unknown, unknown, unknown>

/** What every query does with its fetcher, whichever way it gets it: the reads of
 * `get`, `invalidate` and the keys. One way for both. */
const operations = (definition: Definition, fetcher: Effect.Effect<AnyFetcher, never, unknown>, lends: boolean) => ({
  definition,
  args: definition.args,
  success: definition.success,
  error: definition.error,
  fetcher,
  get: Effect.fnUntraced(function*(value: unknown) {
    const fetch = yield* fetcher
    const got = yield* read(definition, value, fetch, { force: false, lends })
    // Held past its time (or from the storage): a screen draws it and loads behind
    // it, but `get` answers what is fresh, so it waits for that load.
    return yield* Bool.match(got.source === "network" || got.source === "cache", {
      onTrue: () => Effect.succeed(got.data),
      onFalse: () => Effect.map(read(definition, value, fetch, { force: true, lends }), (again) => again.data),
    })
  }),
  invalidate: Effect.fnUntraced(function*(value?: unknown) {
    const store = yield* Store
    // Without arguments, every entry of the query: they all answer to its tag.
    const target = yield* Option.match(Option.liftPredicate(value, Predicate.isNotUndefined), {
      onNone: () => Effect.succeed(tagOf(definition.name)),
      onSome: (given) => entryKey(definition, given),
    })
    yield* store.expire([target])
  }),
  keyOfEffect: (value: unknown) => entryKey(definition, value),
  keyOf: (value: unknown) => keyOf(definition, value),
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
): Defined<Name, ArgsSchema<Args>["Type"], Success["Type"], Error["Type"], Exclude<R, Scope.Scope>> => {
  // The fetch, read erased as every reader runs it: typed by `args` and the schemas above.
  const fetch = unsafeCoerce<AnyFetcher>(options.fetch)
  // Its services are the read's own, as it runs: nothing is captured here.
  return unsafeCoerce<Defined<Name, ArgsSchema<Args>["Type"], Success["Type"], Error["Type"], Exclude<R, Scope.Scope>>>({
    name,
    // Its fetch runs on the services of the read that starts it: that read lends them.
    ...operations(definitionOf(name, options), Effect.succeed(fetch), true),
  })
}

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
  const Base = Context.Service<Self, Fetcher<unknown, unknown, unknown>>()(name)
  // Its fetcher is its Layer's, which awaits the fetches under way before it releases
  // what it acquired: a read lends nothing.
  const ops = operations(definition, Effect.map(Effect.service(Base), (fetcher): AnyFetcher => fetcher), false)
  class QueryClass extends Base {
    static readonly definition = definition
    static readonly args = definition.args
    static readonly success = definition.success
    static readonly error = definition.error
    static toLayer(build: Fetcher<unknown, unknown, unknown> | Effect.Effect<Fetcher<unknown, unknown, unknown>>) {
      return Layer.effect(
        Base,
        Effect.gen(function*() {
          // The services the fetcher needs, captured as the Layer is built.
          // Without the Scope and the span of the Layer's build: a fetch runs in its
          // caller's.
          // Nor the store: a fetch reads the one its read runs in (the router's own).
          const captured = Context.omit(Store)(appServices(yield* Effect.context<never>()))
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
          return (args: unknown, fetch: Fetch) => {
            // A fetch runs with the services of the fiber that runs it before those
            // captured: a branch that gives its own (a region, a language) is read as
            // the branch says. What the fetcher took as it was built stays its own.
            const fetching = Effect.updateContext(made(args, fetch), (own: Context.Context<never>) => Context.merge(captured, own))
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
  return unsafeCoerce<Query<Self, Name, ArgsSchema<Args>["Type"], Success["Type"], Error["Type"]>>(QueryClass)
}
