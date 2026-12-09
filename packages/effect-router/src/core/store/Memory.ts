import { Clock, Effect, Exit, MutableRef, Option, PubSub, Random, Scope, Semaphore } from "effect"
import { KeyValueStore, Persistence } from "effect/persistence"
import { bindCacheKey } from "../CacheKey"
import type { CacheShape } from "../Cache"
import type { LoadSession } from "../Loads"
import * as Generation from "./Generation"
import { expiryBatches } from "./Service"
import type { ExpiryBatch } from "./Service"

/** What a test may inspect of a memory cache, beside its port: what a key's value was
 * built from, as its last load said. */
export interface MemoryInspection {
  readonly dependencies: (key: string) => Effect.Effect<ReadonlyArray<string>>
}

const inspections = new WeakMap<object, MemoryInspection>()

/** The inspection of a memory cache, or of a store over one: None for any other. */
export const inspection = (cache: object): Option.Option<MemoryInspection> => Option.fromUndefinedOr(inspections.get(cache))

/** Lets a store over a memory cache be inspected as the cache is. */
export const inspectAs = (cache: object, by: object): void => {
  for (const inspected of Option.toArray(inspection(cache))) inspections.set(by, inspected)
}

/**
 * The `Cache` that keeps what it holds in memory, and behind memory in the
 * `KeyValueStore` the Layer chooses (memory, or a storage of the platform, as
 * `web/WebStore` gives), with the times each response allowed.
 *
 * - What is held lives in one `Ref`, changed atomically. Every write, expiry and
 *   invalidation moves its clock; a load's answer is written only if neither its key
 *   nor a tag of its data moved since the load began, so a late answer never
 *   overwrites a later one.
 * - Each key has a version: a token written with every value, in this tab or another.
 * - A `PubSub` tells of every key whose value changed.
 * - One session at a time: moving to another drops what memory held, and its storage
 *   and versions become the session's own.
 *
 * `loads` tells which keys load now, which memory keeps while they do.
 */
export const make = (loads: () => Pick<LoadSession, "loading" | "size">): Effect.Effect<
  CacheShape,
  never,
  Scope.Scope | KeyValueStore.KeyValueStore | Persistence.Persistence
> =>
  Effect.gen(function*() {
    const clock = yield* Clock.Clock
    const scope = yield* Scope.Scope
    const kvs = yield* KeyValueStore.KeyValueStore
    const persistence = yield* Persistence.Persistence
    const random = yield* Random.Random
    const consumers = new Set<(key: string) => boolean>()
    const changed = yield* PubSub.unbounded<string>()
    const expired = yield* PubSub.unbounded<string>()
    const batches = yield* PubSub.unbounded<ExpiryBatch>()
    const shared = { clock, kvs, persistence, random, consumers, changed, expired, batches, loads }
    const acquire = Effect.fnUntraced(function*(id: string) {
      const child = yield* Scope.fork(scope)
      const service = yield* Generation.open(id, shared).pipe(
        Effect.provideService(Scope.Scope, child),
        Effect.onError((cause) => Scope.close(child, Exit.failCause(cause))),
      )
      return { identity: id, service, child }
    })
    const rotations = yield* Semaphore.make(1)
    const current = MutableRef.make(yield* acquire(""))
    const service = () => MutableRef.get(current).service
    // Delegate when an Effect runs, so one prepared before a rotation still reads the
    // current session. An operation already in progress retains its original one.
    const cache: CacheShape = {
      current: service,
      [bindCacheKey]: (...args) => Effect.suspend(() => service()[bindCacheKey](...args)),
      peek: (name) => service().peek(name),
      knows: (key) => service().knows(key),
      holds: (...args) => Effect.suspend(() => service().holds(...args)),
      snapshot: (...args) => service().snapshot(...args),
      adopt: (...args) => Effect.suspend(() => service().adopt(...args)),
      revoke: (...args) => Effect.suspend(() => service().revoke(...args)),
      set: (key, data) => Effect.suspend(() => service().set(key, data)),
      update: (key, change) => Effect.suspend(() => service().update(key, change)),
      invalidate: (key) => Effect.suspend(() => service().invalidate(key)),
      version: (key) => Effect.suspend(() => service().version(key)),
      expire: (keys) => Effect.suspend(() => service().expire(keys)),
      dependOn: (key, reads) => Effect.suspend(() => service().dependOn(key, reads)),
      // Moved only to another session: two routers over one cache that follow one
      // session both hear its change, and the second finds it already the session's,
      // with what the first loaded for it.
      rotate: (identity) =>
        rotations.withPermits(1)(Effect.uninterruptibleMask((restore) =>
          Effect.gen(function*() {
            if (MutableRef.get(current).identity === identity) return false
            const next = yield* restore(acquire(identity))
            const old = MutableRef.getAndSet(current, next)
            yield* Scope.close(old.child, Exit.void)
            return true
          })
        )).pipe(Effect.withSpan("Store.rotate")),
      retainWhile: (holds) =>
        Effect.asVoid(Effect.acquireRelease(
          Effect.sync(() => { consumers.add(holds) }),
          () => Effect.sync(() => { consumers.delete(holds) }),
        )),
      changes: PubSub.subscribe(changed),
      expirations: PubSub.subscribe(expired),
      [expiryBatches]: PubSub.subscribe(batches),
    }
    inspections.set(cache, { dependencies: (key) => Effect.suspend(() => service().dependencies(key)) })
    return cache
  })
