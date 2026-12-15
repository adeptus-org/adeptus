// A storage that starts work in the background while the cache writes to it: that work
// inherits the commit phase only while the write that started it holds it. Started
// during one expiry, it writes after the next expiry ends, never beside it.
import { Deferred, Effect, Schema } from "effect"
import { KeyValueStore } from "effect/persistence"
import { expect, it } from "vitest"
import { Store } from "../../src/advanced"
import * as Caches from "../../src/cache"

it.each([false, true])("a write in the background waits for an expiry, started inside another: %s", (inherited) =>
  Effect.runPromise(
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
            if (key === "adeptus:expiry:first" && inherited) yield* Effect.forkChild(worker)
            if (key === "adeptus:expiry:second") {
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
      if (!inherited) yield* Effect.forkChild(worker)
      yield* cache.expire(["second"])
      yield* Deferred.await(done)
      expect(order).toEqual(["begin", "end", "write"])
    }).pipe(Effect.scoped, Effect.provide(KeyValueStore.layerMemory)),
  ),
)
