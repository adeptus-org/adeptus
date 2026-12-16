import { Boolean as Bool, Effect, MutableRef, Option, Result } from "effect"
import type { DataKey } from "../Ids"
import { cacheFailureOwner, cacheOwner, fits, fitting } from "../cache/CacheKey"
import { Lookup } from "../cache/Cache"
import type { CacheSession, Landed, VersionedRead } from "../cache/Cache"
import { CurrentBatch, type Observation } from "./Batch"
import { queryEvidence } from "../cache/CacheContract"
import type { LoadSession } from "../loads/Loads"
import { LoadAbandoned } from "../loads/Producers"
import { markNoStore, NoStoreSeen } from "../query/ReadPolicy"
import { LoadAttempt } from "./LoadAttempt"
import type { Report } from "./LoadAttempt"
import type { ReadOptions } from "../cache/CacheContract"

// A read, as the store makes it: what the cache answers, or the load of its key,
// joined or started, whose answer the cache takes. One session's cache and loads,
// pinned as the read starts.

/** Reads through one session's cache and loads. */
const current = Effect.fnUntraced(function* (answer: Observation) {
  if (!(yield* answer.check)) return false
  for (const check of answer.uncommitted) if (!(yield* check)) return false
  return true
})

export const reader = (cache: CacheSession, loads: LoadSession) => {
  /** One attempt of a key's load: what it brings goes to the cache, which may ask for
   * another (the key was made old in flight). */
  const attempt = Effect.fnUntraced(function* (
    name: DataKey,
    options: ReadOptions,
    from: number,
    retries: number,
  ): Effect.fn.Return<Landed, unknown> {
    const report = MutableRef.make(Option.none<Report>())
    const data = yield* Effect.provideService(options.load, LoadAttempt, {
      key: name,
      complete: (completed) => MutableRef.set(report, Option.some(completed)),
    })
    // What its own load brought must be of its own type, whatever the cache does with it.
    yield* fitting(name, Option.fromUndefinedOr(options.schema), data)
    // All observations belong to the same attempt. Untimed loads can
    // supply their own timing through the advanced Store API.
    const observed = Option.match(MutableRef.get(report), {
      onSome: ({ reads, inputs, freshness }) => ({ reads, inputs, said: freshness }),
      onNone: () => ({
        reads: new Map<string, string>(),
        said: Option.flatMap(Option.fromUndefinedOr(options.freshness), (freshness) => freshness()),
      }),
    })
    const taken = yield* cache.commit(name, options, { data, from, retries, ...observed })
    return yield* Option.match(taken, {
      onSome: Effect.succeed,
      onNone: () =>
        Effect.flatMap(
          cache.begin(name, () => loads.loading(name)),
          (from) => attempt(name, options, from, retries + 1),
        ),
    })
  })
  const load = Effect.fn("Store.load", { captureStackTrace: false })(
    (name: DataKey, options: ReadOptions, from: number) => attempt(name, options, from, 0),
  )

  /** A read, from the network: the load of its key, joined or started. A forced read
   * joins a load that began after the key was last written; any other read joins
   * whatever load is in flight. */
  const fromNetwork = Effect.fnUntraced(function* (
    name: DataKey,
    options: ReadOptions,
  ): Effect.fn.Return<VersionedRead, unknown> {
    const running = yield* loads.inFlight(name)
    const earlier = (yield* CurrentBatch)?.before
    const joined = Option.filter(
      running,
      ({ fiber }) => !earlier?.has(fiber) && (!options.force || cache.joinable(name)),
    )
    const failureOwner = Option.fromUndefinedOr(options[cacheFailureOwner])
    const producer = yield* Option.match(joined, {
      onSome: Effect.succeed,
      onNone: () =>
        loads.start(
          name,
          cache.begin(name, () => loads.loading(name)),
          (from) => load(name, options, from),
          {
            failureOwner,
            onLoad: Option.fromUndefinedOr(options.onLoad),
          },
        ),
    })
    const awaited = yield* producer.await(failureOwner).pipe(
      Effect.map(Option.some),
      Effect.catchIf(
        (error) => error instanceof LoadAbandoned,
        () => Effect.succeedNone,
      ),
    )
    // The load it joined ended with the read that started it: read the key again.
    if (Option.isNone(awaited)) return yield* go(name, options)
    const result = awaited.value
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

  // Only completed observations live here. Concurrent readers still join
  // through Loads, retaining their normal cancellation and borrowing rules.
  const read = Effect.fnUntraced(function* (name: DataKey, options: ReadOptions) {
    const batch = yield* CurrentBatch
    const owner = options[cacheOwner]
    if (!batch || !owner) return yield* go(name, options)
    const reader = (yield* LoadAttempt)?.key
    if (reader !== undefined && !options.force) return yield* go(name, options)
    const prior = batch.find(cache, name)
    const failureOwner = options[cacheFailureOwner] ?? options[queryEvidence]?.error
    // Siblings share a typed failure. A second request by the same producer
    // is an explicit retry. The receiving plan checks its own error schema.
    if (
      prior?.owner === owner &&
      (Result.isSuccess(prior.result) || (prior.failureOwner === failureOwner && !prior.readers.has(reader))) &&
      (yield* current(prior))
    ) {
      prior.readers.add(reader)
      batch.observe?.(prior)
      return yield* Effect.fromResult(prior.result)
    }
    const validate = yield* cache.checkpoint(name, options[queryEvidence]?.tags() ?? [])
    // Successful dependencies already belong to the cache's graph. Failed
    // producers never commit. Carry their missing edges through any fallback
    // that catches them, deduplicating checks shared by several projections.
    const inputs = new Set<Effect.Effect<boolean>>()
    const uncommitted = new Set<Effect.Effect<boolean>>()
    const result = yield* Effect.result(
      Effect.provideService(go(name, options), CurrentBatch, {
        ...batch,
        observe: (input) => {
          inputs.add(input.check)
          if (Result.isFailure(input.result)) uncommitted.add(input.check)
          for (const check of input.uncommitted) uncommitted.add(check)
        },
      }),
    )
    const check = validate(Result.isSuccess(result) ? result.success : undefined)
    if (Result.isFailure(result)) {
      for (const check of inputs) uncommitted.add(check)
    }
    // A concurrent joiner may have published first. Only the producer saw
    // the inputs, but every joiner must be able to retry the failure.
    const joined = batch.find(cache, name)
    if (
      joined &&
      joined !== prior &&
      joined.owner === owner &&
      joined.failureOwner === failureOwner &&
      Result.isFailure(result) &&
      Result.isFailure(joined.result) &&
      Object.is(joined.result.failure, result.failure)
    ) {
      joined.readers.add(reader)
      for (const check of uncommitted) joined.uncommitted.add(check)
      batch.observe?.(joined)
    } else {
      const answer = { owner, failureOwner, check, uncommitted, result, readers: new Set([reader]) }
      batch.remember(cache, name, answer)
      batch.observe?.(answer)
    }
    return yield* Effect.fromResult(result)
  })

  /** What is held, or loads it, once for all who ask at the same time: counted as a
   * reader of its key while it lasts. */
  return (name: DataKey, options: ReadOptions): Effect.Effect<VersionedRead, unknown> =>
    Effect.acquireUseRelease(
      cache.reading(name, 1),
      () => read(name, options),
      () => cache.reading(name, -1),
    ).pipe(Effect.tap((answer) => Effect.when(Effect.map(NoStoreSeen, markNoStore), Effect.succeed(!answer.storable))))
}
