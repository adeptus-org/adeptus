import { Context, Deferred, Effect, Match, Ref, Semaphore } from "effect"

/**
 * The commit phase of a cache: commits of different keys share it, an expiry (or a
 * commit that checks what it was built from) holds it alone.
 *
 * - One waiting to hold it alone goes before every commit that asks after it, so a
 *   stream of commits never keeps an expiry out.
 * - Held again by the fiber that holds it (or one it started meanwhile), it is not
 *   asked again, while that hold lasts: a fiber it started that asks after the hold
 *   ended waits like any other, and one that came in while it lasted keeps the lock
 *   held until it is done, so no other holder runs beside it.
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

/** One hold of the lock, from taking it to giving it back: open while its holder runs,
 * and given back once it closed and every fiber that came into it has left. */
interface Openness {
  readonly open: boolean
  /** The fibers that came into it and have not left. */
  readonly inside: number
}
interface Section {
  readonly state: Ref.Ref<Openness>
  readonly drained: Deferred.Deferred<void>
}

/** What a fiber holds of one lock, and in which hold. A share given back to hold it
 * alone is marked so, not to be given back twice. */
type Held =
  | { readonly _tag: "Shared"; readonly section: Section; readonly givenUp: Ref.Ref<boolean> }
  | { readonly _tag: "Exclusive"; readonly section: Section }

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
  /** Runs `self` as a hold of the lock: what it starts inherits the hold, and the hold
   * is given back once `self` is done and every fiber that came into it has left. */
  const holding =
    (held: (section: Section) => Held) =>
    <A, E, R>(self: Effect.Effect<A, E, R>) =>
      Effect.acquireUseRelease(
        Effect.all({ state: Ref.make<Openness>({ open: true, inside: 0 }), drained: Deferred.make<void>() }),
        (section) => Effect.updateService(self, Holding, (all) => new Map(all).set(identity, held(section))),
        close,
      )

  const close = (section: Section) =>
    Effect.flatMap(
      Ref.modify(section.state, (now) => [now.inside, { ...now, open: false }]),
      (inside) => (inside === 0 ? Effect.void : Deferred.await(section.drained)),
    )

  /** Comes into a hold that is still open; none once it closed. */
  const enter = (section: Section) =>
    Ref.modify(section.state, (now: Openness): readonly [boolean, Openness] =>
      now.open ? [true, { ...now, inside: now.inside + 1 }] : [false, now],
    )
  const leave = (section: Section) =>
    Effect.flatMap(
      Ref.modify(section.state, (now: Openness): readonly [boolean, Openness] => [
        !now.open && now.inside === 1,
        { ...now, inside: now.inside - 1 },
      ]),
      (last) => (last ? Deferred.succeed(section.drained, undefined) : Effect.void),
    )
  /** Runs `self` inside the hold it inherited while that hold is open, else `alone`. */
  const within = <A, E, R>(section: Section, self: Effect.Effect<A, E, R>, alone: Effect.Effect<A, E, R>) =>
    Effect.acquireUseRelease(
      enter(section),
      (entered) => (entered ? self : alone),
      (entered) => (entered ? leave(section) : Effect.void),
    )

  // Each wait goes through `withPermits`, which takes and gives back in one step:
  // interrupted as it takes, nothing is left taken.
  const runShared = <A, E, R>(self: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      // Behind any expiry that came first, which holds the turnstile.
      yield* turnstile.withPermits(1)(Effect.void)
      const givenUp = yield* Ref.make(false)
      return yield* phase.withPermits(1)(holding((section) => ({ _tag: "Shared", section, givenUp }))(self))
    })

  const runExclusive = <A, E, R>(self: Effect.Effect<A, E, R>, share: Ref.Ref<boolean> | null) =>
    Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const gaveUp = share !== null && !(yield* Ref.getAndSet(share, true))
        if (gaveUp) yield* phase.release(1)
        const alone = restore(
          turnstile.withPermits(1)(
            phase.withPermits(PHASE)(holding((section) => ({ _tag: "Exclusive", section }))(self)),
          ),
        )
        if (!gaveUp || share === null) return yield* alone
        // Its share comes back once it is done alone, or gave up waiting: the shared
        // hold gives it back when it ends.
        return yield* alone.pipe(Effect.ensuring(Effect.andThen(phase.take(1), Ref.set(share, false))))
      }),
    )

  const heldNow = Effect.map(Holding, (all) => all.get(identity))
  return {
    shared: (self) =>
      Effect.flatMap(heldNow, (held) =>
        held === undefined ? runShared(self) : within(held.section, self, runShared(self)),
      ),
    exclusive: (self) =>
      Effect.flatMap(heldNow, (held) =>
        held === undefined
          ? runExclusive(self, null)
          : Match.valueTags(held, {
              Exclusive: ({ section }) => within(section, self, runExclusive(self, null)),
              Shared: ({ section, givenUp }) => within(section, runExclusive(self, givenUp), runExclusive(self, null)),
            }),
      ),
  }
})
