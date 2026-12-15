import { Deferred, Effect, Fiber, Option, Schema, Scope } from "effect"
import { KeyValueStore } from "effect/persistence"
import { expect, it } from "vitest"
import { Store } from "../../src/advanced"
import * as Caches from "../../src/cache"

const run = <A>(program: Effect.Effect<A, unknown, Scope.Scope | KeyValueStore.KeyValueStore>) =>
  Effect.runPromise(Effect.scoped(program.pipe(Effect.provide(KeyValueStore.layerMemory))))
const key = Store.key("lesson", Schema.String)
const opts = { staleMillis: 5_000, force: false, schema: Schema.String }

it("an invalidation during a no-store load cannot grant permission to persist that result", () =>
  run(
    Effect.gen(function* () {
      const cache = yield* Caches.make
      const started = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const read = yield* Effect.forkChild(
        cache.read(key.name, {
          ...opts,
          tags: () => ["catalog"],
          freshness: () => Option.some({ freshFor: 0, staleFor: 0, keep: false }),
          load: Effect.gen(function* () {
            yield* Deferred.succeed(started, undefined)
            yield* Deferred.await(release)
            return "private"
          }),
        }),
      )
      yield* Deferred.await(started)
      yield* cache.expire(["catalog"])
      yield* Deferred.succeed(release, undefined)
      const result = yield* Fiber.join(read)
      const kv = yield* KeyValueStore.KeyValueStore
      const stored = yield* kv.get("adeptus:lesson")
      expect({ keep: result.keep, leakedPrivateValue: stored?.includes("private") ?? false }).toEqual({
        keep: false,
        leakedPrivateValue: false,
      })
    }),
  ))

it("a slow persistence read cannot restore data over a later cache.set", () =>
  run(
    Effect.gen(function* () {
      const previous = yield* Caches.make
      yield* previous.read(key.name, { ...opts, load: Effect.succeed("disk v1") })
      const kv = yield* KeyValueStore.KeyValueStore
      const captured = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      let armed = true
      // The first read of the value the storage kept answers only once the test lets it.
      const slow = KeyValueStore.KeyValueStore.of({
        ...kv,
        get: (name) =>
          kv.get(name).pipe(
            Effect.tap(() => {
              if (!armed || name !== "adeptus:lesson") return Effect.void
              armed = false
              return Effect.andThen(Deferred.succeed(captured, undefined), Deferred.await(release))
            }),
          ),
      })
      const cache = yield* Caches.make.pipe(Effect.provideService(KeyValueStore.KeyValueStore, slow))
      const read = yield* Effect.forkChild(cache.read(key.name, { ...opts, load: Effect.succeed("network") }))
      yield* Deferred.await(captured)
      yield* cache.set(key, "edit v2")
      yield* Deferred.succeed(release, undefined)
      const result = yield* Fiber.join(read)
      expect({ returned: result.data, inMemory: Option.getOrNull(cache.peek(key.name))?.data }).toEqual({
        returned: "edit v2",
        inMemory: "edit v2",
      })
    }),
  ))

it("interrupting a write cannot leave updated memory and an accepted obsolete snapshot", () =>
  run(
    Effect.gen(function* () {
      const kv = yield* KeyValueStore.KeyValueStore
      const started = yield* Deferred.make<void>()
      let armed = false
      const slow = KeyValueStore.KeyValueStore.of({
        ...kv,
        get: (name) =>
          kv.get(name).pipe(
            Effect.tap(() => {
              if (!armed || name !== "adeptus:version:lesson") return Effect.void
              armed = false
              return Effect.andThen(Deferred.succeed(started, undefined), Effect.never)
            }),
          ),
      })
      const cache = yield* Caches.make.pipe(Effect.provideService(KeyValueStore.KeyValueStore, slow))
      yield* cache.read(key.name, { ...opts, load: Effect.succeed("v1") })
      const old = yield* cache.version(key.name)
      armed = true
      const write = yield* Effect.forkChild(cache.set(key, "v2"))
      yield* Deferred.await(started)
      yield* Fiber.interrupt(write)
      const data = Option.getOrNull(cache.peek(key.name))?.data
      const acceptsOld = (yield* cache.version(key.name)) === old
      expect(data === "v2" && acceptsOld).toBe(false)
    }),
  ))
