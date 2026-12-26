// The loads in flight, by key, apart from any cache: shared by their readers, ended
// with the session that started them.
import { Deferred, Effect, Exit, Fiber, MutableRef, Option } from "effect"
import { describe, expect, it } from "@effect/vitest"
import type { Landed } from "../../src/core/cache/Cache"
import { Producing } from "../../src/core/loads/Execution"
import { loadingSince } from "../../src/core/cache/Invalidation"
import { revalidation } from "../../src/core/loads/Revalidation"
import * as Loads from "../../src/core/loads/Loads"
import type { Producer } from "../../src/core/loads/Producers"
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

describe("Loads", () => {
  it.effect("a replacement keeps the execution identity only for readers following that load", () =>
    Effect.gen(function* () {
      const loads = yield* Loads.session
      const started = yield* Deferred.make<symbol | undefined>()
      const acquire = (run: Effect.Effect<Landed>) =>
        loads.acquire(
          key,
          Effect.void,
          () => run,
          { ...starting, force: true },
          () => true,
        )
      const producer = yield* acquire(
        Effect.gen(function* () {
          yield* Deferred.succeed(started, yield* Producing)
          return yield* Effect.never
        }),
      )
      expect(yield* Deferred.await(started)).toBe(producer.execution)
      const other = yield* acquire(Effect.die("must join"))
      expect(other).toBe(producer)
      const waiting = yield* Effect.forkChild(producer.await(Option.none()), { startImmediately: true })
      const joining = yield* Effect.forkChild(other.await(Option.none()), { startImmediately: true })
      yield* Fiber.interrupt(joining)
      const next = yield* acquire(Effect.succeed(landed("new"))).pipe(revalidation(loads)(true))
      expect(next).not.toBe(producer)
      expect(next.execution).toBe(producer.execution)
      expect((yield* Fiber.join(waiting)).data).toBe("new")
      const independent = yield* acquire(Effect.succeed(landed("later")))
      expect(independent.execution).not.toBe(next.execution)
      expect((yield* independent.await(Option.none())).data).toBe("later")
    }),
  )

  it.effect("the last expiry of a key says which running load answers it", () =>
    Effect.gen(function* () {
      const loads = yield* Loads.session
      const acquire = (run: Effect.Effect<Landed>) =>
        loads.acquire(
          key,
          Effect.void,
          () => run,
          { ...starting, force: false },
          () => true,
        )
      const running = yield* acquire(Effect.never)
      const expiredAt = (loading: ReadonlyMap<string, Producer>) => ({
        before: loads.pending(),
        known: new Set([key]),
        loading,
      })
      // Made old while it ran, then again once nothing of it was running any more.
      const events = [
        { keys: [key], expiredAt: expiredAt(new Map([[key, running]])) },
        { keys: [key], expiredAt: expiredAt(new Map()) },
      ]
      const next = yield* acquire(Effect.succeed(landed("new"))).pipe(
        revalidation(loads)(false, new Set([key]), undefined, loadingSince(events)),
      )
      expect(next).not.toBe(running)
      expect((yield* next.await(Option.none())).data).toBe("new")
    }),
  )

  it.effect("one load per key, joined by whoever asks while it runs", () =>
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
  )

  it.effect("a load replaced by another is followed to the one that replaced it", () =>
    Effect.gen(function* () {
      const loads = yield* Loads.session
      const first = yield* loads.start(key, Effect.void, () => Effect.as(Effect.never, landed("first")), starting)
      const waiting = yield* Effect.forkChild(first.await(Option.none()))
      const gate = yield* Deferred.make<void>()
      const next = yield* loads.start(
        key,
        Effect.void,
        () => Effect.as(Deferred.await(gate), landed("second")),
        starting,
      )
      expect(next.execution).toBe(first.execution)
      yield* Effect.yieldNow
      yield* Deferred.succeed(gate, undefined)
      expect((yield* Fiber.join(waiting)).data).toBe("second")
    }),
  )

  it.effect("a failure typed by another reader is not this reader's own", () =>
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
  )

  it.effect("follows successive replacements to their own failure, never to a later independent load", () =>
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
  )

  it.effect("a closed session does not forward a late reader to a completed replacement", () =>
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
  )

  it.effect("ending every load ends one a load's finalizer starts too", () =>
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
  )

  it.effect("moving to another session ends every load of the one before", () =>
    Effect.gen(function* () {
      const service = yield* Loads.make
      const before = service.current()
      const { fiber } = yield* before.start(key, Effect.void, () => Effect.as(Effect.never, landed("old")), starting)
      yield* service.rotate
      expect(Exit.hasInterrupts(yield* Fiber.await(fiber))).toBe(true)
      expect(service.current()).not.toBe(before)
      expect(service.current().loading(key)).toBe(false)
    }),
  )
})
