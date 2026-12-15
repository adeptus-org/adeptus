import { Context, Effect, Match, Ref, Semaphore } from "effect"

/**
 * The commit phase of a cache: commits of different keys share it, an expiry (or a
 * commit that checks what it was built from) holds it alone.
 *
 * - One waiting to hold it alone goes before every commit that asks after it, so a
 *   stream of commits never keeps an expiry out.
 * - Held again by the fiber that holds it (or one it started meanwhile), it is not
 *   asked again.
 * - A shared holder that asks to hold it alone gives its share back first, so two
 *   holders that do so at once never wait for each other, and takes it again once it
 *   is done alone (or is interrupted while it waits). Another holder may hold the
 *   phase alone in between: what the first read before asking is not known to be
 *   current.
 * - Interrupted while waiting or holding, it gives back what it took.
 *
 * Two semaphores: the phase, whose permits commits share and an expiry takes all of,
 * and a turnstile every commit passes and an expiry holds while it waits and runs.
 */
export interface CommitLock {
  /** Runs `self` beside other commits, after any expiry waiting before it. */
  readonly shared: <A, E, R>(self: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
  /** Runs `self` alone. */
  readonly exclusive: <A, E, R>(self: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
}

/** What a fiber holds of one lock. A share given back to hold it alone is marked so,
 * not to be given back twice. */
type Held = { readonly _tag: "Shared"; readonly givenUp: Ref.Ref<boolean> } | { readonly _tag: "Exclusive" }

/** More commits than can ever run at once: an expiry takes them all. */
const PHASE = 2 ** 30

/** What the running fiber holds of each lock, and the fibers it starts inside one. */
const Holding = /*#__PURE__*/ Context.Reference<ReadonlyMap<object, Held>>("adeptus/cache/CommitLock/Holding", {
  defaultValue: () => new Map(),
})

export const make: Effect.Effect<CommitLock> = /*#__PURE__*/ Effect.gen(function* () {
  const phase = yield* Semaphore.make(PHASE)
  const turnstile = yield* Semaphore.make(1)
  // This lock, among those a fiber holds.
  const identity = {}
  const holding =
    (held: Held) =>
    <A, E, R>(self: Effect.Effect<A, E, R>) =>
      Effect.updateService(self, Holding, (all) => new Map(all).set(identity, held))

  // Each wait goes through `withPermits`, which takes and gives back in one step:
  // interrupted as it takes, nothing is left taken.
  const runShared = <A, E, R>(self: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      // Behind any expiry that came first, which holds the turnstile.
      yield* turnstile.withPermits(1)(Effect.void)
      const givenUp = yield* Ref.make(false)
      return yield* phase.withPermits(1)(holding({ _tag: "Shared", givenUp })(self))
    })

  const runExclusive = <A, E, R>(self: Effect.Effect<A, E, R>, share: Ref.Ref<boolean> | null) =>
    Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const gaveUp = share !== null && !(yield* Ref.getAndSet(share, true))
        if (gaveUp) yield* phase.release(1)
        const alone = restore(turnstile.withPermits(1)(phase.withPermits(PHASE)(holding({ _tag: "Exclusive" })(self))))
        if (!gaveUp || share === null) return yield* alone
        // Its share comes back once it is done alone, or gave up waiting: the shared
        // hold gives it back when it ends.
        return yield* alone.pipe(Effect.ensuring(Effect.andThen(phase.take(1), Ref.set(share, false))))
      }),
    )

  const heldNow = Effect.map(Holding, (all) => all.get(identity))
  return {
    shared: (self) => Effect.flatMap(heldNow, (held) => (held === undefined ? runShared(self) : self)),
    exclusive: (self) =>
      Effect.flatMap(heldNow, (held) =>
        held === undefined
          ? runExclusive(self, null)
          : Match.valueTags(held, {
              Exclusive: () => self,
              Shared: ({ givenUp }) => runExclusive(self, givenUp),
            }),
      ),
  }
})
