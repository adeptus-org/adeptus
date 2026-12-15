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

export const make: Effect.Effect<KeyedLock, never, Scope.Scope> = /*#__PURE__*/ Effect.gen(function* () {
  const locks = yield* RcMap.make<string, Semaphore.Semaphore, never, never>({ lookup: () => Semaphore.make(1) })
  return {
    // The lock is borrowed in a scope of the lock's own, handed to the borrowing alone:
    // `self` keeps the Scope of its caller, were it to ask for one.
    withLock: (key) => (self) =>
      Effect.scopedWith((scope) =>
        Effect.flatMap(Scope.provide(RcMap.get(locks, key), scope), (lock) => lock.withPermits(1)(self)),
      ),
    held: Effect.map(RcMap.keys(locks), (keys) => [...keys]),
  }
})
