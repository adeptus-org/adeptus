// A worker started inside a storage operation has to acquire its own permits.
// Whether started inside the first expiry or outside it, the worker must wait
// for the second expiry when that is the one running at the time of the write.
import { Deferred, Effect, Schema } from "effect"
import { KeyValueStore } from "effect/persistence"
import { expect, it } from "@effect/vitest"
import { Store } from "../../src/advanced"
import * as Caches from "../../src/cache"

// Live: the second expiry's storage write takes 25 real milliseconds.
it.live.each([false, true])(
  "a write in the background waits for an expiry, started inside another: %s",
  (startedInside) =>
    Effect.gen(function* () {
      const kv = yield* KeyValueStore.KeyValueStore
      const task = yield* Deferred.make<Effect.Effect<void>>()
      const done = yield* Deferred.make<void>()
      const order: Array<string> = []
      const worker = Effect.flatMap(Deferred.await(task), (work) => work)
      const adapter = KeyValueStore.KeyValueStore.of({
        ...kv,
        set: (key, value) =>
          Effect.gen(function* () {
            if (key === "adeptus-v3:0::expiry:first" && startedInside) yield* Effect.forkChild(worker)
            if (key === "adeptus-v3:0::expiry:second") {
              order.push("begin")
              yield* Deferred.succeed(task, write)
              yield* Effect.sleep("25 millis")
              order.push("end")
            }
            yield* kv.set(key, value)
          }),
      })
      const cache = yield* Caches.make.pipe(Effect.provideService(KeyValueStore.KeyValueStore, adapter))
      const write = Effect.gen(function* () {
        yield* cache.set(Store.key("other", Schema.String), "updated")
        order.push("write")
        yield* Deferred.succeed(done, undefined)
      }).pipe(Effect.orDie)
      yield* cache.expire(["first"])
      if (!startedInside) yield* Effect.forkChild(worker)
      yield* cache.expire(["second"])
      yield* Deferred.await(done)
      expect(order).toEqual(["begin", "end", "write"])
    }).pipe(Effect.provide(KeyValueStore.layerMemory)),
)
