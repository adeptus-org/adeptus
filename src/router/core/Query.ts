import { Context, Duration, Effect, Exit, Layer, Option, Predicate, Ref, Schema } from "effect"
import type { Scope } from "effect"
import { unsafeCoerce } from "./coerce"
import { appServices } from "./services"
import { synchronousExit } from "./synchronous"
import * as Freshness from "./Freshness"
import type { FreshnessMode } from "./Route"
import { InvalidQueryArgs } from "./errors"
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
export type NoServices = Schema.Top & {
  readonly DecodingServices: never
  readonly EncodingServices: never
}

/** The arguments schema of an `args` option: the schema, or the struct of its fields. */
export type ArgsSchema<Args> = Args extends Schema.Top ? Args
  : Args extends Schema.Struct.Fields ? Schema.Struct<Args>
  : never

/** What the router reads of any query: its definition, the types erased. */
export interface Definition {
  readonly name: string
  readonly args: Schema.Codec<any, any>
  readonly success: Schema.Codec<any, any>
  readonly error: Schema.Codec<any, any>
  readonly staleMillis: number
  readonly freshness: FreshnessMode
  /** `wait`: a stale entry is never drawn; its read waits for the load. */
  readonly whenStale: "draw" | "wait"
  /** Loaded by the client only: a server's render never loads, ships or streams it. */
  readonly clientOnly: boolean
  readonly tags: (args: unknown) => ReadonlyArray<string>
}

/** The type of a query class, as `Service` makes it. */
export interface Query<in out Self, in out Name extends string, in out Args, in out A, in out E>
  extends Context.ServiceClass<Self, Name, Fetcher<Args, A, E>>
{
  readonly definition: Definition
  readonly args: Schema.Codec<Args, any>
  readonly success: Schema.Codec<A, any>
  readonly error: Schema.Codec<E, any>
  /** Provides the fetcher, from a function or an Effect that builds one once (and may
   * use services: they are captured as the Layer is built). A query built from others
   * `get`s them in its fetcher: their services are the Layer's, and the store is the
   * router's own, the one each read runs in, never one captured here. */
  toLayer<R = never, LE = never, LR = never>(
    build: Fetcher<Args, A, E> | ((args: Args, fetch: Fetch) => Effect.Effect<A, E, R>) | Effect.Effect<(args: Args, fetch: Fetch) => Effect.Effect<A, E, R>, LE, LR>,
  ): Layer.Layer<Self, LE, Exclude<LR, Scope.Scope> | Exclude<R, Store>>
  /** What the store holds under one entry if it is fresh, or the load of it, once for
   * every reader: never a value past its time. */
  get(args: Args): Effect.Effect<A, E | InvalidQueryArgs, Self | Store>
  /** Makes one entry old, or every entry of the query without arguments: what a
   * screen shows is loaded again at once, the rest before it is drawn next. */
  invalidate(args?: Args): Effect.Effect<void, InvalidQueryArgs, Store>
  /** The store key if encoding succeeds synchronously. Use keyOfEffect to
   * wait for an asynchronous encoder or inspect InvalidQueryArgs. */
  keyOf(args: Args): string | null
  keyOfEffect(args: Args): Effect.Effect<string, InvalidQueryArgs>
}

/** Any query, its types erased: what a route holds. */
export type Any = Query<any, string, any, any, any>


/**
 * JSON with its object keys sorted, `undefined` properties dropped and `-0` kept
 * apart from `0`: `{ a, b }` and `{ b, a }` are one entry. None for a value JSON
 * cannot carry, which an args schema's JSON codec never gives.
 */
const canonical = (u: unknown): Option.Option<string> => {
  if (u === null || typeof u === "boolean") return Option.some(String(u))
  if (typeof u === "string") return Option.some(JSON.stringify(u))
  if (typeof u === "number") {
    if (!Number.isFinite(u)) return Option.none()
    return Option.some(Object.is(u, -0) ? "-0" : String(u))
  }
  if (Array.isArray(u)) {
    return Option.map(Option.all(Array.from(u, (item: unknown) => canonical(item))), (parts) => `[${parts.join(",")}]`)
  }
  if (Predicate.isObject(u)) {
    const proto: unknown = Object.getPrototypeOf(u)
    if (proto !== Object.prototype && proto !== null) return Option.none()
    const fields = Object.entries(u).filter(([, value]) => value !== undefined).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    return Option.map(
      Option.all(fields.map(([name, value]) => Option.map(canonical(value), (text) => `${JSON.stringify(name)}:${text}`))),
      (parts) => `{${parts.join(",")}}`,
    )
  }
  return Option.none()
}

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
export const keyOf = (definition: Definition, args: unknown): string | null => {
  const exit = synchronousExit(entryKey(definition, args))
  return Exit.isSuccess(exit) ? exit.value : null
}

/** An entry's timing as its query reads it: what the response said (or its
 * `staleTime`), never drawn stale when the query waits (`whenStale: "wait"`). */
export const timingOf = (definition: Definition, said: Freshness.Freshness | undefined): Freshness.Freshness | undefined =>
  definition.whenStale === "wait" ? { freshFor: said?.freshFor ?? null, staleFor: 0, keep: said?.keep ?? true } : said

/** Where the entries a load reads are told, when someone listens: a server's render
 * ships a load's output for no longer than the shortest of what it read. */
export const Reads = Context.Reference<Ref.Ref<ReadonlyMap<string, Read>> | null>("effect-router/QueryReads", {
  defaultValue: () => null,
})

/** What a load read of one entry: whether it may be kept, and its version then. */
export interface Read {
  readonly keep: boolean
  readonly version: string
}

/** How long what was built from these reads may be reused: no longer than its own
 * time or than any entry it read, and not at all past one `no-store`. */
export const boundByReads = Effect.fnUntraced(function*(store: StoreShape, read: ReadonlyMap<string, Read>, ownMillis: number) {
  if (read.size === 0) return undefined
  if ([...read.values()].some(({ keep }) => !keep)) return { freshFor: 0, staleFor: 0, keep: false } satisfies Freshness.Freshness
  let fresh = ownMillis
  let usable = Number.POSITIVE_INFINITY
  for (const key of read.keys()) {
    const lifetime = yield* store.lifetime(key)
    if (!lifetime) continue
    fresh = Math.min(fresh, lifetime.freshFor)
    if (lifetime.usableFor !== null) usable = Math.min(usable, lifetime.usableFor)
  }
  return { freshFor: fresh, staleFor: Math.max(0, usable - fresh), keep: true } satisfies Freshness.Freshness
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
    const data = yield* Effect.provideService(run, Reads, reads)
    const read = yield* Ref.get(reads)
    yield* store.dependOn(key, new Map([...read].map(([dep, { version }]) => [dep, version])))
    return { data, bound: yield* boundByReads(store, read, ownMillis), keys: new Set(read.keys()) }
  })

/** A query's own time: its `staleTime`; none past what it reads when it has none. */
export const ownMillisOf = (definition: Definition) =>
  definition.freshness === "staleTime" ? definition.staleMillis : Number.POSITIVE_INFINITY

/** Reads an entry through the store, with a fetcher and what a fetch is handed: what
 * `get` does, and the router for a route that reads a query. */
export const read = (
  definition: Definition,
  args: unknown,
  fetcher: Fetcher<unknown, unknown, unknown>,
  options: { readonly force: boolean; readonly signal?: AbortSignal; readonly cache?: RequestCache } = { force: false },
) =>
  Effect.gen(function*() {
    const store = yield* Store
    const key = yield* entryKey(definition, args)
    const reads = yield* Reads
    let said: Freshness.Freshness | undefined
    let fromReads: Freshness.Freshness | undefined
    const http = definition.freshness === "http"
    const got = yield* store.read(key, {
      staleMillis: definition.staleMillis,
      force: options.force,
      schema: definition.success,
      freshness: () => Freshness.combined(timingOf(definition, http ? said : undefined), fromReads),
      tags: () => [tagOf(definition.name), ...definition.tags(args)],
      // The fetch's own signal, aborted when the fetch ends or is interrupted. A query
      // built from others (its fetcher `get`s them) is told when they change.
      load: Effect.map(tracking(store, key, ownMillisOf(definition), Effect.scoped(Effect.flatMap(Effect.abortSignal, (own) =>
        fetcher(args, {
          signal: options.signal ? AbortSignal.any([own, options.signal]) : own,
          cache: options.cache ?? (options.force || store.knows(key) ? "no-cache" : "default"),
          respond: (response) => {
            if (http) said = Freshness.fromHeaders(response instanceof Headers ? response : response.headers)
          },
        })))), ({ bound, data }) => {
        fromReads = bound
        return data
      }),
    })
    // Told to a load that listens: which entry it read, and whether it may be kept.
    if (reads) {
      const version = yield* store.version(key)
      yield* Ref.update(reads, (seen) => new Map([...seen, [key, { keep: (seen.get(key)?.keep ?? true) && got.keep, version }]]))
    }
    return got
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
    /** Loaded by the client only (a browser API, something not worth a server's
     * time): a server's render never loads, ships or streams it; a screen whose data
     * it is, the client draws. */
    readonly clientOnly?: boolean
    readonly tags?: (args: ArgsSchema<Args>["Type"]) => ReadonlyArray<string>
  },
): Query<Self, Name, ArgsSchema<Args>["Type"], Success["Type"], Error["Type"]> => {
  // Schemas that need no services, as the overload's constraint says: read as codecs.
  const args = options.args === undefined
    ? Schema.Struct({})
    : Schema.isSchema(options.args)
    ? unsafeCoerce<Schema.Codec<any, any>>(options.args)
    : unsafeCoerce<Schema.Codec<any, any>>(Schema.Struct(unsafeCoerce<Schema.Struct.Fields>(options.args)))
  const definition: Definition = {
    name,
    args,
    success: unsafeCoerce<Schema.Codec<any, any>>(options.success),
    error: unsafeCoerce<Schema.Codec<any, any>>(options.error ?? Schema.Never),
    staleMillis: options.staleTime === undefined ? 0 : Duration.toMillis(options.staleTime),
    freshness: options.freshness ?? (options.staleTime === undefined ? "http" : "staleTime"),
    whenStale: options.whenStale ?? "draw",
    clientOnly: options.clientOnly ?? false,
    tags: (value) => options.tags ? options.tags(unsafeCoerce<ArgsSchema<Args>["Type"]>(value)) : [],
  }
  const Base = Context.Service<Self, Fetcher<unknown, unknown, unknown>>()(name)
  class QueryClass extends Base {
    static readonly definition = definition
    static readonly args = definition.args
    static readonly success = definition.success
    static readonly error = definition.error
    static toLayer(build: unknown) {
      return Layer.effect(
        Base,
        Effect.gen(function*() {
          // The services the fetcher needs, captured as the Layer is built.
          // Without the Scope and the span of the Layer's build: a fetch runs in its
          // caller's.
          // Nor the store: a fetch reads the one its read runs in (the router's own).
          const captured = Context.omit(Store)(appServices(yield* Effect.context<never>()))
          const made = Effect.isEffect(build) ? yield* unsafeCoerce<Effect.Effect<Fetcher<unknown, unknown, unknown>>>(build) : unsafeCoerce<Fetcher<unknown, unknown, unknown>>(build)
          return (args: unknown, fetch: Fetch) => Effect.provide(made(args, fetch), captured)
        }),
      )
    }
    static get(value: unknown) {
      return Effect.gen(function*() {
        const fetcher = yield* Base
        const got = yield* read(definition, value, fetcher)
        // Held past its time (or from the storage): a screen draws it and loads behind
        // it, but `get` answers what is fresh, so it waits for that load.
        if (got.source === "network" || got.source === "cache") return got.data
        return (yield* read(definition, value, fetcher, { force: true })).data
      })
    }
    static invalidate(value?: unknown) {
      return Effect.gen(function*() {
        const store = yield* Store
        yield* store.expire([value === undefined ? tagOf(name) : yield* entryKey(definition, value)])
      })
    }
    static keyOfEffect(value: unknown) {
      return entryKey(definition, value)
    }
    static keyOf(value: unknown) {
      return keyOf(definition, value)
    }
  }
  // The class made from the definition, typed by it.
  return unsafeCoerce<Query<Self, Name, ArgsSchema<Args>["Type"], Success["Type"], Error["Type"]>>(QueryClass)
}
