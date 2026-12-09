import { Context, Effect, Match, MutableRef, Semaphore } from "effect"

/**
 * The commit phase of a cache: commits of different keys share it, an expiry (or a
 * commit that checks what it was built from) holds it alone. One waiting to hold it
 * alone goes before every commit that asks after it, so a stream of commits never
 * keeps an expiry out. Over two semaphores: a turnstile that one waiting to hold it
 * alone keeps closed, and the permits a commit borrows one of. Held again by the fiber
 * that holds it (or one it started meanwhile), it is not asked again. Interrupted while
 * waiting or holding, it gives back what it took.
 */
export interface CommitLock {
  /** Runs `self` beside other commits, after any expiry waiting before it. */
  readonly shared: <A, E, R>(self: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
  /** Runs `self` alone. */
  readonly exclusive: <A, E, R>(self: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
}

type Held = "none" | "shared" | "exclusive"

const ALL = Number.MAX_SAFE_INTEGER
const instances = MutableRef.make(0)

export const make: Effect.Effect<CommitLock> = Effect.gen(function*() {
  const permits = yield* Semaphore.make(ALL)
  const turnstile = yield* Semaphore.make(1)
  // What the running fiber holds of this lock, and the fibers it starts inside it.
  const Holding = Context.Reference<Held>(`effect-router/cache/CommitLock/${MutableRef.incrementAndGet(instances)}`, {
    defaultValue: () => "none",
  })
  const holding = (held: Exclude<Held, "none">) => <A, E, R>(self: Effect.Effect<A, E, R>) => Effect.provideService(self, Holding, held)
  return {
    shared: (self) =>
      Effect.flatMap(Holding, (held) =>
        Match.value(held).pipe(
          Match.when("none", () => Effect.andThen(turnstile.withPermit(Effect.void), permits.withPermit(holding("shared")(self)))),
          Match.orElse(() => self),
        )),
    exclusive: (self) =>
      Effect.flatMap(Holding, (held) =>
        Match.value(held).pipe(
          Match.when("exclusive", () => self),
          // A commit that turns out to need it alone asks for the rest of the permits.
          Match.when("shared", () => turnstile.withPermit(permits.withPermits(ALL - 1)(holding("exclusive")(self)))),
          Match.orElse(() => turnstile.withPermit(permits.withPermits(ALL)(holding("exclusive")(self)))),
        )),
  }
})
