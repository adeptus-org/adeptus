import { Effect, RcMap, Scope, Semaphore } from "effect"

/**
 * One lock per key, for as long as something holds it or waits for it: a key no
 * write is using has no lock, so an app that writes many keys over its life does
 * not keep a lock for each. Over `RcMap`, whose count frees a key's lock once its
 * last user lets go.
 */
export interface KeyedLock {
  /** Runs `self` alone among the users of `key`. */
  readonly withLock: (key: string) => <A, E, R>(self: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
  /** The keys that have a lock now: those held or waited for. */
  readonly held: Effect.Effect<ReadonlyArray<string>>
}

export const make: Effect.Effect<KeyedLock, never, Scope.Scope> = Effect.gen(function*() {
  const locks = yield* RcMap.make({ lookup: (_: string) => Semaphore.make(1) })
  return {
    withLock: (key) => (self) => Effect.scoped(Effect.flatMap(RcMap.get(locks, key), (lock) => lock.withPermits(1)(self))),
    held: Effect.map(RcMap.keys(locks), (keys) => [...keys]),
  }
})
