import { Context, Deferred, Effect, Match, MutableRef } from "effect"

/**
 * The commit phase of a cache: commits of different keys share it, an expiry (or a
 * commit that checks what it was built from) holds it alone. One waiting to hold it
 * alone goes before every commit that asks after it, so a stream of commits never
 * keeps an expiry out. Held again by the fiber that holds it (or one it started
 * meanwhile), it is not asked again; a shared holder that upgrades to exclusive
 * releases its shared hold first so concurrent upgrades never deadlock. Interrupted
 * while waiting or holding, it gives back what it took.
 */
export interface CommitLock {
  /** Runs `self` beside other commits, after any expiry waiting before it. */
  readonly shared: <A, E, R>(self: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
  /** Runs `self` alone. */
  readonly exclusive: <A, E, R>(self: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
}

type Held =
  | { readonly _tag: "None" }
  | { readonly _tag: "Shared"; readonly released: MutableRef.MutableRef<boolean> }
  | { readonly _tag: "Exclusive" }

interface Waiter {
  readonly kind: "shared" | "exclusive"
  readonly deferred: Deferred.Deferred<void>
  granted: boolean
}

const NONE: Held = { _tag: "None" }
const EXCLUSIVE: Held = { _tag: "Exclusive" }
const instances = MutableRef.make(0)

export const make: Effect.Effect<CommitLock> = Effect.sync(() => {
  let readers = 0
  let writer = false
  const queue: Array<Waiter> = []

  const wakeNext = () => {
    while (queue.length > 0) {
      const head = queue[0]!
      if (head.kind === "exclusive") {
        if (readers === 0 && !writer) {
          queue.shift()
          writer = true
          head.granted = true
          Deferred.doneUnsafe(head.deferred, Effect.void)
        }
        break
      }
      if (writer) break
      queue.shift()
      readers++
      head.granted = true
      Deferred.doneUnsafe(head.deferred, Effect.void)
    }
  }

  const releaseShared = () => {
    readers--
    if (readers === 0) wakeNext()
  }

  const releaseExclusive = (downgradeToShared: boolean) => {
    writer = false
    if (downgradeToShared) readers++
    wakeNext()
  }

  const waitFor = (kind: "shared" | "exclusive", restore: <A, E, R>(e: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>) => {
    const waiter: Waiter = { kind, deferred: Deferred.makeUnsafe<void>(), granted: false }
    queue.push(waiter)
    return Effect.onInterrupt(restore(Deferred.await(waiter.deferred)), () =>
      Effect.sync(() => {
        if (waiter.granted) {
          if (kind === "exclusive") releaseExclusive(false)
          else releaseShared()
        } else {
          const idx = queue.indexOf(waiter)
          if (idx !== -1) queue.splice(idx, 1)
          wakeNext()
        }
      }))
  }

  // What the running fiber holds of this lock, and the fibers it starts inside it.
  const Holding = Context.Reference<Held>(`effect-router/cache/CommitLock/${MutableRef.incrementAndGet(instances)}`, {
    defaultValue: () => NONE,
  })
  const holding = (held: Held) => <A, E, R>(self: Effect.Effect<A, E, R>) => Effect.provideService(self, Holding, held)

  const runShared = <A, E, R>(self: Effect.Effect<A, E, R>) => {
    const released = MutableRef.make(false)
    return Effect.uninterruptibleMask((restore) =>
      Effect.gen(function*() {
        if (!writer && queue.length === 0) {
          readers++
        } else {
          yield* waitFor("shared", restore)
        }
        return yield* Effect.ensuring(
          restore(holding({ _tag: "Shared", released })(self)),
          Effect.sync(() => {
            if (!MutableRef.get(released)) releaseShared()
          }),
        )
      })
    )
  }

  const runExclusive = <A, E, R>(self: Effect.Effect<A, E, R>, shared?: MutableRef.MutableRef<boolean>) =>
    Effect.uninterruptibleMask((restore) =>
      Effect.gen(function*() {
        const gaveUp = shared !== undefined && !MutableRef.getAndSet(shared, true)
        if (gaveUp) releaseShared()
        if (!writer && readers === 0 && queue.length === 0) {
          writer = true
        } else {
          yield* waitFor("exclusive", restore)
        }
        return yield* Effect.ensuring(
          restore(holding(EXCLUSIVE)(self)),
          Effect.sync(() => {
            if (gaveUp) MutableRef.set(shared, false)
            releaseExclusive(gaveUp)
          }),
        )
      })
    )

  return {
    shared: (self) =>
      Effect.flatMap(Holding, (held) =>
        Match.value(held).pipe(
          Match.tag("None", () => runShared(self)),
          Match.orElse(() => self),
        )),
    exclusive: (self) =>
      Effect.flatMap(Holding, (held) =>
        Match.value(held).pipe(
          Match.tag("Exclusive", () => self),
          Match.tag("Shared", ({ released }) => runExclusive(self, released)),
          Match.tag("None", () => runExclusive(self)),
          Match.exhaustive,
        )),
  }
})
