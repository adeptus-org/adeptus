import { Boolean as Bool, Effect, identity, MutableRef, Option } from "effect"
import { Scope } from "effect"
import type { DataKey } from "../Ids"
import { cacheFailureOwner, fits, fitting } from "../cache/CacheKey"
import { Lookup } from "../cache/Cache"
import { previousOf } from "../cache/CacheLookup"
import type { CacheSession, Landed, VersionedRead } from "../cache/Cache"
import type { LoadSession } from "../loads/Loads"
import { LoadAbandoned, Visit } from "../loads/Producers"
import { policyFor } from "../loads/Revalidation"
import { markNoStore, NoStoreSeen } from "../query/ReadPolicy"
import { LoadAttempt } from "./LoadAttempt"
import type { Report } from "./LoadAttempt"
import type { ReadOptions } from "../cache/CacheContract"

// A read, as the store makes it: what the cache answers, or the load of its key,
// joined or started, whose answer the cache takes. One session's cache and loads,
// pinned as the read starts.

/** Reads through one session's cache and loads. */
export const reader = (cache: CacheSession, loads: LoadSession, knows: (key: string) => boolean) => {
  /** One attempt of a key's load: what it brings goes to the cache, which may ask for
   * another (the key was made old in flight). */
  const attempt = Effect.fnUntraced(function* (
    name: DataKey,
    options: ReadOptions,
    retries: number,
  ): Effect.fn.Return<Option.Option<Landed>, unknown, Scope.Scope> {
    const from = yield* cache.begin(name)
    const report = MutableRef.make(Option.none<Report>())
    const data = yield* Effect.provideService(options.load, LoadAttempt, {
      scope: yield* Scope.Scope,
      key: name,
      force: options.force,
      // Only the producer knows the effective intent after joining or replacing a load.
      cache: options.force || knows(name) ? "no-cache" : "default",
      complete: (completed) => MutableRef.set(report, Option.some(completed)),
    })
    // What its own load brought must be of its own type, whatever the cache does with it.
    yield* fitting(name, Option.fromUndefinedOr(options.schema), data)
    // All observations belong to the same attempt. Untimed loads can
    // supply their own timing through the advanced Store API.
    const completed = MutableRef.get(report)
    const observed = Option.match(completed, {
      onSome: ({ reads, inputs, recovered, freshness }) => ({ reads, inputs, recovered, said: freshness }),
      onNone: () => ({
        reads: new Map<string, string>(),
        said: Option.flatMap(Option.fromUndefinedOr(options.freshness), (freshness) => freshness()),
      }),
    })
    return yield* cache.commit(name, options, { data, from, retries, ...observed })
  })
  // Registration belongs to Loads. Every retry in that producer owns a
  // separate scope, including preparation and the final cache decision.
  const load = Effect.fn("Store.load", { captureStackTrace: false })(function* (
    name: DataKey,
    options: ReadOptions,
  ): Effect.fn.Return<Landed, unknown> {
    for (let retries = 0; ; retries++) {
      const result = yield* Effect.scoped(attempt(name, options, retries))
      if (Option.isSome(result)) return result.value
    }
  })

  /** A forced read needs a producer started since the last write. During a
   * refresh its input policy must also cover what this read requires. */
  const fromNetwork = Effect.fnUntraced(function* (
    name: DataKey,
    options: ReadOptions,
  ): Effect.fn.Return<VersionedRead, unknown> {
    const failureOwner = Option.fromUndefinedOr(options[cacheFailureOwner])
    // The cache holds no no-store answer, but knows the revision the last one made. An
    // answer that made none carries the revision its load began at, which another's may be.
    const isCurrent = (landed: Landed) =>
      landed.keep || (previousOf(landed) !== undefined && cache.isCurrent?.(name, landed.version) === true)
    const producer = yield* loads.acquire(
      name,
      Effect.void,
      (_, force) => load(name, { ...options, force }),
      {
        force: options.force,
        failureOwner,
        isCurrent,
        onJoin: options.onJoin,
        onLoad: Option.fromUndefinedOr(options.onLoad),
      },
      () => cache.joinable(name),
    )
    // A refresh that joins the load answering its expiry waits beside the readers that
    // started it, and holds it no more than they do: a new visit still retries it.
    const answering = (yield* policyFor(name))?.answering?.(name) === producer
    const awaited = yield* producer.await(failureOwner).pipe(
      answering ? Effect.provideService(Visit, { replaces: Number.NEGATIVE_INFINITY }) : identity,
      Effect.map(Option.some),
      Effect.catchIf(
        (error) => error instanceof LoadAbandoned,
        () => Effect.succeedNone,
      ),
    )
    // The load it joined ended with the read that started it: read the key again.
    if (Option.isNone(awaited)) return yield* go(name, options)
    const result = awaited.value
    // The load that answered an expiry of what it read ended with an answer that is not
    // its key's: one still older than a change after its reloads, or a no-store one
    // something replaced since. Read again, and that load is not joined again. A no-store
    // answer still current is this reader's too: it waited for it as the load's own did.
    if (answering && !isCurrent(result)) return yield* go(name, options)
    // The load is shared: its answer may be of another read's type.
    return yield* Bool.match(yield* fits(Option.fromUndefinedOr(options.schema), result.data), {
      onTrue: () => Effect.succeed<VersionedRead>({ ...result, source: "network" }),
      onFalse: () => go(name, { ...options, force: true }),
    })
  })

  const go = Effect.fn("Store.read", { captureStackTrace: false })(function* (
    name: DataKey,
    options: ReadOptions,
  ): Effect.fn.Return<VersionedRead, unknown> {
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
    Effect.acquireUseRelease(
      cache.reading(name, 1),
      () =>
        Effect.flatMap(LoadAttempt, (parent) => {
          if (!parent) return go(name, options)
          // Transfer interest before this reader leaves, even if the parent
          // later recovers a typed failure from this input.
          const pin = Effect.acquireRelease(cache.reading(name, 1), () => cache.reading(name, -1))
          const observed = Effect.andThen(pin, loads.hints.using(name))
          return Effect.andThen(Scope.provide(observed, parent.scope), go(name, options))
        }),
      () => cache.reading(name, -1),
    ).pipe(Effect.tap((answer) => Effect.when(Effect.map(NoStoreSeen, markNoStore), Effect.succeed(!answer.storable))))
}
