import { Cause, Deferred, Effect, Exit, Fiber, Schema, Scope, Option } from "effect"
import { KeyValueStore, Persistence } from "effect/persistence"
import { expect, it } from "@effect/vitest"
import { Route, Router } from "../../src"
import { Store } from "../../src/advanced"
import * as Navigation from "../../src/navigation"
import * as Caches from "../../src/cache"
import { headless } from "../support/headless"

const persisted = <A>(
  task: Effect.Effect<A, unknown, Scope.Scope | KeyValueStore.KeyValueStore | Persistence.Persistence>,
) => task.pipe(Effect.provide(Persistence.layerKvs), Effect.provide(KeyValueStore.layerMemory))

const counter = Store.key("counter", Schema.Number)

// A write builds the entry it commits after waiting on storage (the key's version).
// What a read puts in the entry meanwhile, outside the key's lock, must survive it.
it.effect("a write waiting on its version keeps the schema a read installed meanwhile", () =>
  persisted(
    Effect.gen(function* () {
      const backing = yield* KeyValueStore.KeyValueStore
      const inside = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      let armed = true
      const kv = KeyValueStore.KeyValueStore.of({
        ...backing,
        get: (name) =>
          backing.get(name).pipe(
            Effect.tap(() => {
              if (!armed || name !== "adeptus:version:counter") return Effect.void
              armed = false
              return Effect.andThen(Deferred.succeed(inside, undefined), Deferred.await(release))
            }),
          ),
      })
      const store = yield* Caches.make.pipe(Effect.provideService(KeyValueStore.KeyValueStore, kv))
      const writer = yield* Effect.forkChild(store.set(counter, 2))
      yield* Deferred.await(inside)
      // Installs the key's schema and starts a load that never answers.
      const reader = yield* Effect.forkChild(
        store.read(counter.name, { staleMillis: 60_000, force: false, schema: Schema.Number, load: Effect.never }),
        { startImmediately: true },
      )
      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(writer)
      expect(Option.getOrNull(store.peek("counter"))?.data).toBe(2)
      // The schema is still the key's: a write that does not fit it is refused.
      const wrong = yield* Effect.exit(store.set(Store.key("counter", Schema.String), "two"))
      expect(Exit.isFailure(wrong) && Cause.hasDies(wrong.cause)).toBe(true)
      expect(Option.getOrNull(store.peek("counter"))?.data).toBe(2)
      yield* Fiber.interrupt(reader)
    }),
  ),
)

it.effect("validates shared in-memory data without making it persistent", () =>
  persisted(
    Effect.gen(function* () {
      const store = yield* Caches.make
      const route = Route.define({
        id: "memory",
        key: () => "count",
        dataSchema: Schema.Number,
        load: () => Effect.succeed(42),
      })
      const router = yield* Router.make({ routes: Route.tree([{ path: "/", route }]) }).pipe(
        Store.provide(store),
        Effect.provide(Navigation.layerMemory("https://app.test/")),
        Effect.provide(headless),
      )
      yield* router.firstScreen
      yield* store.update(Store.key("count", Schema.Number), (n) => n + 1)
      expect(Option.getOrNull(store.peek("count"))?.data).toBe(43)
      const restored = yield* Caches.make
      expect(yield* restored.holds("count", Schema.Number)).toBe(false)
    }),
  ),
)
