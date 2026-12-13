import { Effect, MutableRef, Option, Schema } from "effect"
import type { DataKey } from "../Ids"
import { cacheFailureOwner, InvalidCacheWrite } from "../cache/CacheKey"
import { Lookup } from "../cache/Cache"
import type { CacheSession, Landed, VersionedRead } from "../cache/Cache"
import { BeforeRefresh, type LoadSession } from "../loads/Loads"
import { markNoStore, NoStoreSeen } from "../query/ReadPolicy"
import { LoadAttempt } from "./LoadAttempt"
import type { Report } from "./LoadAttempt"
import type { ReadOptions } from "../cache/CacheContract"

// A read, as the store makes it: what the cache answers, or the load of its key,
// joined or started, whose answer the cache takes. One session's cache and loads,
// pinned as the read starts.

/** A load's answer that does not fit the schema it was read with dies with
 * `InvalidCacheWrite`: it is never kept, nor loaded again in the hope of another. */
const fitting = (name: DataKey, options: ReadOptions, data: unknown): Effect.Effect<void> =>
  Option.match(Option.fromNullishOr(options.schema), {
    onNone: () => Effect.void,
    onSome: (schema) => Schema.decodeUnknownEffect(Schema.toType(schema))(data).pipe(
      Effect.catch((error) => Effect.die(new InvalidCacheWrite({ key: name, issue: error.message }))),
      Effect.asVoid,
    ),
  })

/** Reads through one session's cache and loads. */
export const reader = (cache: CacheSession, loads: LoadSession) => {
  /** One attempt of a key's load: what it brings goes to the cache, which may ask for
   * another (the key was made old in flight). */
  const attempt = Effect.fnUntraced(function*(name: DataKey, options: ReadOptions, from: number, retries: number): Effect.fn.Return<Landed, unknown> {
      const report = MutableRef.make(Option.none<Report>())
      const data = yield* Effect.provideService(options.load, LoadAttempt, {
        key: name,
        complete: (completed) => MutableRef.set(report, Option.some(completed)),
      })
      // What its own load brought must be of its own type, whatever the cache does with it.
      yield* fitting(name, options, data)
      const heard = MutableRef.get(report)
      const reads = Option.getOrElse(Option.map(heard, (report) => report.reads), (): ReadonlyMap<string, string> => new Map())
      // What the attempt's response said, or the read's own word when it says nothing.
      const freshness = Option.orElse(Option.flatMapNullishOr(heard, (report) => report.freshness), () => Option.fromNullishOr(options.freshness))
      const said = Option.flatMap(freshness, (freshness) => freshness())
      const inputs = Option.getOrUndefined(Option.flatMapNullishOr(heard, (report) => report.inputs))
      const taken = yield* cache.commit(name, options, { data, from, retries, reads, inputs, said })
      return yield* Option.match(taken, {
        onSome: Effect.succeed,
        onNone: () => Effect.flatMap(cache.begin(name, () => loads.loading(name)), (from) => attempt(name, options, from, retries + 1)),
      })
    })
  const load = Effect.fn("Store.load")((name: DataKey, options: ReadOptions, from: number) => attempt(name, options, from, 0))

  /** A read, from the network: the load of its key, joined or started. A forced read
   * joins a load that began after the key was last written; any other read joins
   * whatever load is in flight. */
  const fromNetwork = Effect.fnUntraced(function*(name: DataKey, options: ReadOptions): Effect.fn.Return<VersionedRead, unknown> {
      const running = yield* loads.inFlight(name)
      const earlier = yield* BeforeRefresh
      const joined = Option.filter(running, (fiber) => !Option.exists(earlier, (set) => set.has(fiber)) && (!options.force || cache.joinable(name)))
      const fiber = yield* Option.match(joined, {
        onSome: Effect.succeed,
        onNone: () => loads.start(name, cache.begin(name, () => loads.loading(name)), (from) => load(name, options, from), {
          failureOwner: options[cacheFailureOwner],
          onLoad: options.onLoad,
        }),
      })
      const result = yield* loads.await(name, fiber, options[cacheFailureOwner])
      // The load is shared: its answer may be of another read's type.
      const misfit = yield* Option.match(Option.fromNullishOr(options.schema), {
        onNone: () => Effect.succeedNone,
        onSome: (schema) => Effect.option(Effect.flip(Schema.decodeUnknownEffect(Schema.toType(schema))(result.data))),
      })
      return yield* Option.match(misfit, {
        onNone: () => Effect.succeed<VersionedRead>({ ...result, source: "network" }),
        onSome: () => go(name, { ...options, force: true }),
      })
    })

  const go = Effect.fn("Store.read")(function*(name: DataKey, options: ReadOptions): Effect.fn.Return<VersionedRead, unknown> {
    yield* Effect.annotateCurrentSpan({ key: name, force: options.force })
    const found = yield* cache.lookup(name, options, loads.loading(name))
    return yield* Lookup.$match(found, {
      Answered: ({ read }) => Effect.succeed(read),
      Again: ({ options }) => go(name, options),
      Network: () => fromNetwork(name, options),
    })
  })

  /** What is held, or loads it, once for all who ask at the same time: counted as a
   * reader of its key while it lasts. */
  return (name: DataKey, options: ReadOptions): Effect.Effect<VersionedRead, unknown> =>
    Effect.acquireUseRelease(cache.reading(name, 1), () => go(name, options), () => cache.reading(name, -1)).pipe(
      Effect.tap((answer) => Effect.when(Effect.map(NoStoreSeen, markNoStore), Effect.succeed(!answer.storable))),
    )
}
