// The commit phase of the memory cache: an expiry waiting to hold it alone goes before
// the commits that ask after it, and an interruption gives back what was taken.
import { Deferred, Effect, Fiber, MutableRef } from "effect"
import { TestClock } from "effect/testing"
import { expect, it } from "@effect/vitest"
import * as CommitLock from "../../src/cache/session/CommitLock"

it.effect("an expiry enters while commits keep coming", () =>
  Effect.gen(function* () {
    const lock = yield* CommitLock.make
    const committed = MutableRef.make(0)
    // Writers that commit for ever, each commit two ticks long, started a tick apart:
    // at every moment one of them holds a permit, so the permits are never all free.
    const commit = lock.shared(
      Effect.andThen(
        Effect.sleep("2 millis"),
        Effect.sync(() => MutableRef.increment(committed)),
      ),
    )
    const writers = yield* Effect.forEach(
      Array.from({ length: 4 }, (_, i) => i),
      (i) => Effect.forkChild(Effect.delay(Effect.forever(commit), `${i} millis`)),
    )
    yield* TestClock.adjust("5 millis")
    const entered = yield* Deferred.make<number>()
    const expiry = yield* Effect.forkChild(
      lock.exclusive(Effect.andThen(Deferred.succeed(entered, MutableRef.get(committed)), Effect.sleep("2 millis"))),
    )
    yield* TestClock.adjust("3 millis")
    const before = MutableRef.get(committed)
    expect(before).toBeGreaterThan(0)
    expect(yield* Deferred.isDone(entered)).toBe(true)
    // While it holds the phase alone, nothing commits.
    yield* TestClock.adjust("1 millis")
    expect(MutableRef.get(committed)).toBe(before)
    yield* Fiber.join(expiry)
    yield* Effect.forEach(writers, Fiber.interrupt)
  }),
)

it.effect("an interrupted expiry, waiting or holding, gives the phase back", () =>
  Effect.gen(function* () {
    const lock = yield* CommitLock.make
    const held = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    const commit = yield* Effect.forkChild(
      lock.shared(Effect.andThen(Deferred.succeed(held, undefined), Deferred.await(release))),
    )
    yield* Deferred.await(held)
    // Waiting behind the commit: interrupted, it leaves the turnstile open.
    const waiting = yield* Effect.forkChild(lock.exclusive(Effect.void))
    yield* Effect.yieldNow
    yield* Fiber.interrupt(waiting)
    expect(yield* lock.shared(Effect.succeed("after a waiting expiry"))).toBe("after a waiting expiry")
    yield* Deferred.succeed(release, undefined)
    yield* Fiber.join(commit)
    // Holding it alone: interrupted, every permit comes back.
    const inside = yield* Deferred.make<void>()
    const holding = yield* Effect.forkChild(
      lock.exclusive(Effect.andThen(Deferred.succeed(inside, undefined), Effect.never)),
    )
    yield* Deferred.await(inside)
    yield* Fiber.interrupt(holding)
    expect(yield* lock.exclusive(Effect.succeed("alone again"))).toBe("alone again")
    expect(yield* lock.shared(Effect.succeed("shared again"))).toBe("shared again")
  }),
)

it.effect("held again by the fiber that holds it, it is not asked again", () =>
  Effect.gen(function* () {
    const lock = yield* CommitLock.make
    expect(yield* lock.exclusive(lock.shared(lock.exclusive(Effect.succeed(1))))).toBe(1)
    expect(yield* lock.shared(lock.shared(Effect.succeed(2)))).toBe(2)
  }),
)

it.effect("two concurrent shared holders upgrading to exclusive do not deadlock", () =>
  Effect.gen(function* () {
    const lock = yield* CommitLock.make
    const bothShared = yield* Deferred.make<void>()
    const entered = MutableRef.make(0)
    const order: Array<string> = []
    const upgrade = (label: string) =>
      lock.shared(
        Effect.gen(function* () {
          if (MutableRef.incrementAndGet(entered) === 2) yield* Deferred.succeed(bothShared, undefined)
          yield* Deferred.await(bothShared)
          return yield* lock.exclusive(
            Effect.gen(function* () {
              order.push(`${label}:start`)
              yield* Effect.yieldNow
              order.push(`${label}:end`)
              return label
            }),
          )
        }),
      )
    const [a, b] = yield* Effect.all([upgrade("a"), upgrade("b")], { concurrency: "unbounded" })
    expect([a, b]).toEqual(["a", "b"])
    // Exclusive sections never interleaved.
    expect(order[0]!.slice(0, 1)).toBe(order[1]!.slice(0, 1))
    expect(order[2]!.slice(0, 1)).toBe(order[3]!.slice(0, 1))
    // Lock is completely free afterwards.
    expect(yield* lock.exclusive(Effect.succeed("free"))).toBe("free")
  }),
)

// Sixty seeds of a dozen fibers on the TestClock: CPU work a loaded machine stretches,
// hence its budget.
it.effect(
  "whatever the interleaving, nothing runs beside a holder alone, and every holder gets in",
  () =>
    Effect.gen(function* () {
      // Many seeds of one small generator: each picks, for each of a dozen fibers, what it
      // asks (a commit, an expiry, a commit that then holds it alone, nested asks), when
      // it starts and how long it holds; some are interrupted halfway.
      for (let seed = 1; seed <= 60; seed++) {
        let state = seed
        const next = (n: number) => {
          state = (state * 1103515245 + 12345) % 2147483648
          return state % n
        }
        const lock = yield* CommitLock.make
        const inside = { shared: 0, exclusive: 0 }
        const broken: Array<string> = []
        const done = MutableRef.make(0)
        const enter = (kind: "shared" | "exclusive") =>
          Effect.sync(() => {
            if (kind === "exclusive" && (inside.exclusive > 0 || inside.shared > 0))
              broken.push(`seed ${seed}: alone beside others`)
            if (kind === "shared" && inside.exclusive > 0) broken.push(`seed ${seed}: shared beside one alone`)
            inside[kind]++
          })
        const leave = (kind: "shared" | "exclusive") =>
          Effect.sync(() => {
            inside[kind]--
          })
        const hold = (kind: "shared" | "exclusive", millis: number) =>
          Effect.acquireUseRelease(
            enter(kind),
            () => Effect.sleep(`${millis} millis`),
            () => leave(kind),
          )
        const plans = [
          () => lock.shared(hold("shared", 1 + next(3))),
          () => lock.exclusive(hold("exclusive", 1 + next(2))),
          // A commit that checks what it was built from: it gives its share up while alone.
          () => lock.shared(Effect.andThen(hold("shared", 1), lock.exclusive(hold("exclusive", 1)))),
          () => lock.exclusive(lock.shared(hold("exclusive", 1))),
          () =>
            lock.shared(
              Effect.andThen(
                lock.shared(hold("shared", 1)),
                Effect.forkChild(lock.shared(Effect.void)).pipe(Effect.flatMap(Fiber.join)),
              ),
            ),
        ]
        const fibers = yield* Effect.forEach(
          Array.from({ length: 12 }, () => next(plans.length)),
          (pick) =>
            Effect.forkChild(
              Effect.delay(
                Effect.andThen(
                  plans[pick]!(),
                  Effect.sync(() => MutableRef.increment(done)),
                ),
                `${next(4)} millis`,
              ),
            ),
        )
        const interrupted = fibers.filter(() => next(5) === 0)
        yield* TestClock.adjust("2 millis")
        // Not waited for here: one that gave its share up takes it back as it ends, which may wait for the clock.
        yield* Effect.forEach(interrupted, (fiber) => Effect.forkChild(Fiber.interrupt(fiber)))
        // A tick at a time, until every holder is done (or 200 ticks went by, and the wait
        // below says which is stuck): a holder that got in late starts its own sleep then.
        const pending = () => fibers.some((fiber) => fiber.pollUnsafe() === undefined)
        for (let tick = 0; tick < 200 && pending(); tick++) yield* TestClock.adjust("1 millis")
        yield* Effect.forEach(fibers, Fiber.await)
        expect(broken).toEqual([])
        expect(MutableRef.get(done) + interrupted.length).toBeGreaterThanOrEqual(fibers.length)
        expect(inside).toEqual({ shared: 0, exclusive: 0 })
        // Nothing was left taken: alone, at once.
        expect(yield* lock.exclusive(Effect.succeed("free"))).toBe("free")
      }
    }),
  30_000,
)

it.effect("an interrupted shared-to-exclusive upgrade does not corrupt permits", () =>
  Effect.gen(function* () {
    const lock = yield* CommitLock.make
    const blockerHeld = yield* Deferred.make<void>()
    const releaseBlocker = yield* Deferred.make<void>()
    const blocker = yield* Effect.forkChild(
      lock.shared(Effect.andThen(Deferred.succeed(blockerHeld, undefined), Deferred.await(releaseBlocker))),
    )
    yield* Deferred.await(blockerHeld)
    const upgrading = yield* Effect.forkChild(lock.shared(lock.exclusive(Effect.succeed("never"))))
    yield* Effect.yieldNow
    yield* Fiber.interrupt(upgrading)
    yield* Deferred.succeed(releaseBlocker, undefined)
    yield* Fiber.join(blocker)
    expect(yield* lock.exclusive(Effect.succeed("clean"))).toBe("clean")
  }),
)

// A fiber started inside a hold inherits it only while the hold lasts: started inside an
// expiry, it asks after that expiry ended and waits behind the next one like any other.
it.live("a fiber that asks after the hold it started in ended waits like any other", () =>
  Effect.gen(function* () {
    const lock = yield* CommitLock.make
    const ready = yield* Deferred.make<void>()
    const order: Array<string> = []
    const stale = yield* lock.exclusive(
      Effect.forkChild(Effect.andThen(Deferred.await(ready), lock.shared(Effect.sync(() => order.push("write"))))),
    )
    yield* lock.exclusive(
      Effect.gen(function* () {
        order.push("begin")
        yield* Deferred.succeed(ready, undefined)
        yield* Effect.sleep("10 millis")
        order.push("end")
      }),
    )
    yield* Fiber.join(stale)
    expect(order).toEqual(["begin", "end", "write"])
  }),
)

// One that came in while the hold lasted keeps it until it is done: the next expiry does
// not run beside what it still writes.
it.live("a fiber that came into a hold keeps it until it is done", () =>
  Effect.gen(function* () {
    const lock = yield* CommitLock.make
    const inside = yield* Deferred.make<void>()
    const finish = yield* Deferred.make<void>()
    const order: Array<string> = []
    // The holder starts a fiber that comes in, and is done before it.
    const holder = yield* Effect.forkChild(
      lock.exclusive(
        Effect.andThen(
          Effect.forkChild(
            lock.shared(
              Effect.gen(function* () {
                yield* Deferred.succeed(inside, undefined)
                yield* Deferred.await(finish)
                order.push("child done")
              }),
            ),
          ),
          Effect.andThen(
            Deferred.await(inside),
            Effect.sync(() => order.push("holder done")),
          ),
        ),
      ),
    )
    yield* Deferred.await(inside)
    const next = yield* Effect.forkChild(lock.exclusive(Effect.sync(() => order.push("next expiry"))))
    yield* Effect.sleep("10 millis")
    expect(order).toEqual(["holder done"])
    yield* Deferred.succeed(finish, undefined)
    yield* Fiber.join(holder)
    yield* Fiber.join(next)
    expect(order).toEqual(["holder done", "child done", "next expiry"])
  }),
)

// The holder itself, and what it starts and waits for, still come in without asking.
it.effect("comes in again from the holder and from a fiber it waits for", () =>
  Effect.gen(function* () {
    const lock = yield* CommitLock.make
    const result = yield* lock.exclusive(
      Effect.gen(function* () {
        const nested = yield* lock.exclusive(lock.shared(Effect.succeed(1)))
        const fiber = yield* Effect.forkChild(lock.exclusive(Effect.succeed(2)))
        return nested + (yield* Fiber.join(fiber))
      }),
    )
    expect(result).toBe(3)
  }),
)
