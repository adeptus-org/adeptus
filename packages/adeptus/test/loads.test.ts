// The loads in flight, by key, apart from any cache: shared by their readers, ended
// with the session that started them.
import { Deferred, Effect, Exit, Fiber, MutableRef, Option } from "effect"
import type { Scope } from "effect"
import { describe, expect, it } from "vitest"
import type { Landed } from "../src/core/cache/Cache"
import * as Loads from "../src/core/loads/Loads"
import { DataKey, spent } from "../src/core/store/Store"

const key = DataKey.make("k")

const landed = (data: unknown): Landed => ({ data, keep: true, storable: true, version: "v", lifetime: spent, at: 0, builtFrom: [] })
const run = <A, E>(program: Effect.Effect<A, E, Scope.Scope>) => Effect.runPromise(Effect.scoped(program))

describe("Loads", () => {
  it("one load per key, joined by whoever asks while it runs", () =>
    run(Effect.gen(function*() {
      const loads = yield* Loads.session
      const gate = yield* Deferred.make<void>()
      const started = MutableRef.make(0)
      const fiber = yield* loads.start(key, Effect.sync(() => MutableRef.incrementAndGet(started)), () => Effect.as(Deferred.await(gate), landed("one")), {})
      expect(loads.loading(key)).toBe(true)
      const joined = Option.getOrThrow(yield* loads.inFlight(key))
      expect(joined).toBe(fiber)
      yield* Deferred.succeed(gate, undefined)
      expect((yield* loads.await(key, joined, undefined)).data).toBe("one")
      expect(MutableRef.get(started)).toBe(1)
    })))

  it("a load replaced by another is followed to the one that replaced it", () =>
    run(Effect.gen(function*() {
      const loads = yield* Loads.session
      const first = yield* loads.start(key, Effect.void, () => Effect.as(Effect.never, landed("first")), {})
      const waiting = yield* Effect.forkChild(loads.await(key, first, undefined))
      const gate = yield* Deferred.make<void>()
      yield* loads.start(key, Effect.void, () => Effect.as(Deferred.await(gate), landed("second")), {})
      yield* Effect.yieldNow
      yield* Deferred.succeed(gate, undefined)
      expect((yield* Fiber.join(waiting)).data).toBe("second")
    })))

  it("a failure typed by another reader is not this reader's own", () =>
    run(Effect.gen(function*() {
      const loads = yield* Loads.session
      const owner = {}
      const fiber = yield* loads.start(key, Effect.void, () => Effect.fail("typed"), { failureOwner: owner })
      expect(yield* Effect.flip(loads.await(key, fiber, owner))).toBe("typed")
      const other = yield* Effect.exit(loads.await(key, fiber, {}))
      expect(Exit.isFailure(other) && Exit.hasDies(other)).toBe(true)
    })))

  it("ending every load ends one a load's finalizer starts too", () =>
    run(Effect.gen(function*() {
      const loads = yield* Loads.session
      const late = yield* Deferred.make<Fiber.Fiber<Landed, unknown>>()
      yield* loads.start(key, Effect.void, () =>
        Effect.as(Effect.never, landed("never")).pipe(Effect.onInterrupt(() =>
          Effect.flatMap(loads.start(DataKey.make("other"), Effect.void, () => Effect.as(Effect.never, landed("never")), {}), (fiber) => Deferred.succeed(late, fiber)))), {})
      yield* loads.interruptAll
      const other = yield* Deferred.await(late)
      expect(Exit.hasInterrupts(yield* Fiber.await(other))).toBe(true)
      expect(loads.size()).toBe(0)
    })))

  it("moving to another session ends every load of the one before", () =>
    run(Effect.gen(function*() {
      const service = yield* Loads.make
      const before = service.current()
      const fiber = yield* before.start(key, Effect.void, () => Effect.as(Effect.never, landed("old")), {})
      yield* service.rotate
      expect(Exit.hasInterrupts(yield* Fiber.await(fiber))).toBe(true)
      expect(service.current()).not.toBe(before)
      expect(service.current().loading(key)).toBe(false)
    })))
})
