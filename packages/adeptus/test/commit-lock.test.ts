// The commit phase of the memory cache: an expiry waiting to hold it alone goes before
// the commits that ask after it, and an interruption gives back what was taken.
import { Deferred, Effect, Fiber, MutableRef } from "effect"
import { TestClock } from "effect/testing"
import { expect, it } from "vitest"
import * as CommitLock from "../src/cache/session/CommitLock"

const run = <A>(body: Effect.Effect<A>) => Effect.runPromise(body.pipe(Effect.provide(TestClock.layer())))

it("an expiry enters while commits keep coming", () => run(Effect.gen(function*() {
  const lock = yield* CommitLock.make
  const committed = MutableRef.make(0)
  // Writers that commit for ever, each commit two ticks long, started a tick apart:
  // at every moment one of them holds a permit, so the permits are never all free.
  const commit = lock.shared(Effect.andThen(Effect.sleep("2 millis"), Effect.sync(() => MutableRef.increment(committed))))
  const writers = yield* Effect.forEach(Array.from({ length: 4 }, (_, i) => i), (i) =>
    Effect.forkChild(Effect.delay(Effect.forever(commit), `${i} millis`)))
  yield* TestClock.adjust("5 millis")
  const entered = yield* Deferred.make<number>()
  const expiry = yield* Effect.forkChild(lock.exclusive(Effect.andThen(Deferred.succeed(entered, MutableRef.get(committed)), Effect.sleep("2 millis"))))
  yield* TestClock.adjust("3 millis")
  const before = MutableRef.get(committed)
  expect(before).toBeGreaterThan(0)
  expect(yield* Deferred.isDone(entered)).toBe(true)
  // While it holds the phase alone, nothing commits.
  yield* TestClock.adjust("1 millis")
  expect(MutableRef.get(committed)).toBe(before)
  yield* Fiber.join(expiry)
  yield* Effect.forEach(writers, Fiber.interrupt)
})))

it("an interrupted expiry, waiting or holding, gives the phase back", () => run(Effect.gen(function*() {
  const lock = yield* CommitLock.make
  const held = yield* Deferred.make<void>()
  const release = yield* Deferred.make<void>()
  const commit = yield* Effect.forkChild(lock.shared(Effect.andThen(Deferred.succeed(held, undefined), Deferred.await(release))))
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
  const holding = yield* Effect.forkChild(lock.exclusive(Effect.andThen(Deferred.succeed(inside, undefined), Effect.never)))
  yield* Deferred.await(inside)
  yield* Fiber.interrupt(holding)
  expect(yield* lock.exclusive(Effect.succeed("alone again"))).toBe("alone again")
  expect(yield* lock.shared(Effect.succeed("shared again"))).toBe("shared again")
})))

it("held again by the fiber that holds it, it is not asked again", () => run(Effect.gen(function*() {
  const lock = yield* CommitLock.make
  expect(yield* lock.exclusive(lock.shared(lock.exclusive(Effect.succeed(1))))).toBe(1)
  expect(yield* lock.shared(lock.shared(Effect.succeed(2)))).toBe(2)
})))

it("two concurrent shared holders upgrading to exclusive do not deadlock", () => run(Effect.gen(function*() {
  const lock = yield* CommitLock.make
  const bothShared = yield* Deferred.make<void>()
  const entered = MutableRef.make(0)
  const order: Array<string> = []
  const upgrade = (label: string) =>
    lock.shared(Effect.gen(function*() {
      if (MutableRef.incrementAndGet(entered) === 2) yield* Deferred.succeed(bothShared, undefined)
      yield* Deferred.await(bothShared)
      return yield* lock.exclusive(Effect.gen(function*() {
        order.push(`${label}:start`)
        yield* Effect.yieldNow
        order.push(`${label}:end`)
        return label
      }))
    }))
  const [a, b] = yield* Effect.all([upgrade("a"), upgrade("b")], { concurrency: "unbounded" })
  expect([a, b]).toEqual(["a", "b"])
  // Exclusive sections never interleaved.
  expect(order[0]!.slice(0, 1)).toBe(order[1]!.slice(0, 1))
  expect(order[2]!.slice(0, 1)).toBe(order[3]!.slice(0, 1))
  // Lock is completely free afterwards.
  expect(yield* lock.exclusive(Effect.succeed("free"))).toBe("free")
})))

it("an interrupted shared-to-exclusive upgrade does not corrupt permits", () => run(Effect.gen(function*() {
  const lock = yield* CommitLock.make
  const blockerHeld = yield* Deferred.make<void>()
  const releaseBlocker = yield* Deferred.make<void>()
  const blocker = yield* Effect.forkChild(lock.shared(Effect.andThen(Deferred.succeed(blockerHeld, undefined), Deferred.await(releaseBlocker))))
  yield* Deferred.await(blockerHeld)
  const upgrading = yield* Effect.forkChild(lock.shared(lock.exclusive(Effect.succeed("never"))))
  yield* Effect.yieldNow
  yield* Fiber.interrupt(upgrading)
  yield* Deferred.succeed(releaseBlocker, undefined)
  yield* Fiber.join(blocker)
  expect(yield* lock.exclusive(Effect.succeed("clean"))).toBe("clean")
})))
