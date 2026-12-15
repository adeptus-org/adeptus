// The loads in flight, by key, apart from any cache: shared by their readers, ended
// with the session that started them.
import { Deferred, Effect, Exit, Fiber, MutableRef, Option } from "effect"
import type { Scope } from "effect"
import { describe, expect, it } from "vitest"
import type { Landed } from "../../src/core/cache/Cache"
import * as Loads from "../../src/core/loads/Loads"
import { DataKey, spent } from "../../src/core/store/Store"

const key = DataKey.make("k")
const starting: Loads.Starting = { failureOwner: Option.none(), onLoad: Option.none() }

const landed = (data: unknown): Landed => ({
  data,
  keep: true,
  storable: true,
  version: "v",
  lifetime: spent,
  at: 0,
  builtFrom: [],
})
const run = <A, E>(program: Effect.Effect<A, E, Scope.Scope>) => Effect.runPromise(Effect.scoped(program))

describe("Loads", () => {
  it("one load per key, joined by whoever asks while it runs", () =>
    run(
      Effect.gen(function* () {
        const loads = yield* Loads.session
        const gate = yield* Deferred.make<void>()
        const started = MutableRef.make(0)
        const producer = yield* loads.start(
          key,
          Effect.sync(() => MutableRef.incrementAndGet(started)),
          () => Effect.as(Deferred.await(gate), landed("one")),
          starting,
        )
        expect(loads.loading(key)).toBe(true)
        const joined = Option.getOrThrow(yield* loads.inFlight(key))
        expect(joined).toBe(producer)
        yield* Deferred.succeed(gate, undefined)
        expect((yield* joined.await(Option.none())).data).toBe("one")
        expect(MutableRef.get(started)).toBe(1)
      }),
    ))

  it("a load replaced by another is followed to the one that replaced it", () =>
    run(
      Effect.gen(function* () {
        const loads = yield* Loads.session
        const first = yield* loads.start(key, Effect.void, () => Effect.as(Effect.never, landed("first")), starting)
        const waiting = yield* Effect.forkChild(first.await(Option.none()))
        const gate = yield* Deferred.make<void>()
        yield* loads.start(key, Effect.void, () => Effect.as(Deferred.await(gate), landed("second")), starting)
        yield* Effect.yieldNow
        yield* Deferred.succeed(gate, undefined)
        expect((yield* Fiber.join(waiting)).data).toBe("second")
      }),
    ))

  it("a failure typed by another reader is not this reader's own", () =>
    run(
      Effect.gen(function* () {
        const loads = yield* Loads.session
        const owner = Option.some({})
        const producer = yield* loads.start(key, Effect.void, () => Effect.fail("typed"), {
          ...starting,
          failureOwner: owner,
        })
        expect(yield* Effect.flip(producer.await(owner))).toBe("typed")
        const other = yield* Effect.exit(producer.await(Option.some({})))
        expect(Exit.isFailure(other) && Exit.hasDies(other)).toBe(true)
      }),
    ))

  it("follows successive replacements to their own failure, never to a later independent load", () =>
    run(
      Effect.gen(function* () {
        const loads = yield* Loads.session
        const owner = Option.some({})
        const first = yield* loads.start(key, Effect.void, () => Effect.never, starting)
        yield* loads.start(key, Effect.void, () => Effect.never, starting)
        const replacement = yield* loads.start(key, Effect.void, () => Effect.fail("typed"), {
          ...starting,
          failureOwner: owner,
        })
        yield* Fiber.await(replacement.fiber)
        yield* loads.start(key, Effect.void, () => Effect.never, starting)
        expect(yield* Effect.flip(first.await(owner))).toBe("typed")
        expect(Exit.hasDies(yield* Effect.exit(first.await(Option.some({}))))).toBe(true)
      }),
    ))

  it("a closed session does not forward a late reader to a completed replacement", () =>
    run(
      Effect.gen(function* () {
        const service = yield* Loads.make
        const session = service.current()
        const first = yield* session.start(key, Effect.void, () => Effect.never, starting)
        const second = yield* session.start(key, Effect.void, () => Effect.succeed(landed("old")), starting)
        yield* Fiber.await(second.fiber)
        yield* service.rotate
        expect(Exit.hasInterrupts(yield* Effect.exit(first.await(Option.none())))).toBe(true)
        expect(session.size()).toBe(0)
        expect(session.loading(key)).toBe(false)
      }),
    ))

  it("ending every load ends one a load's finalizer starts too", () =>
    run(
      Effect.gen(function* () {
        const loads = yield* Loads.session
        const late = yield* Deferred.make<Fiber.Fiber<Landed, unknown>>()
        const nested = DataKey.make("other")
        yield* loads.start(
          key,
          Effect.void,
          () =>
            Effect.as(Effect.never, landed("never")).pipe(
              Effect.onInterrupt(() =>
                Effect.flatMap(
                  loads.start(nested, Effect.void, () => Effect.as(Effect.never, landed("never")), starting),
                  ({ fiber }) => Deferred.succeed(late, fiber),
                ),
              ),
            ),
          starting,
        )
        yield* loads.interruptAll
        const other = yield* Deferred.await(late)
        expect(Exit.hasInterrupts(yield* Fiber.await(other))).toBe(true)
        expect(loads.size()).toBe(0)
        expect(loads.loading(key)).toBe(false)
        expect(loads.loading(nested)).toBe(false)
        expect(loads.pending().has(other)).toBe(false)
        const next = yield* loads.start(key, Effect.void, () => Effect.succeed(landed("next")), starting)
        expect((yield* next.await(Option.none())).data).toBe("next")
      }),
    ))

  it("moving to another session ends every load of the one before", () =>
    run(
      Effect.gen(function* () {
        const service = yield* Loads.make
        const before = service.current()
        const { fiber } = yield* before.start(key, Effect.void, () => Effect.as(Effect.never, landed("old")), starting)
        yield* service.rotate
        expect(Exit.hasInterrupts(yield* Fiber.await(fiber))).toBe(true)
        expect(service.current()).not.toBe(before)
        expect(service.current().loading(key)).toBe(false)
      }),
    ))
})
