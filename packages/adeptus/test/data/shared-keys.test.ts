// The store's shared keys.
import { Deferred, Effect, Fiber, Layer, Schema, Scope, Option } from "effect"
import { KeyValueStore, Persistence } from "effect/persistence"
import { expect, it } from "vitest"
import { Query, Route, Router } from "../../src"
import { Store } from "../../src/advanced"
import * as Navigation from "../../src/navigation"
import * as Caches from "../../src/cache"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

const run = <A>(
  program: Effect.Effect<A, unknown, Scope.Scope | KeyValueStore.KeyValueStore | Persistence.Persistence>,
) =>
  Effect.runPromise(
    Effect.scoped(program.pipe(Effect.provide(Persistence.layerKvs), Effect.provide(KeyValueStore.layerMemory))),
  )

it("two updates of one key, one held at the version, both count", () =>
  run(
    Effect.gen(function* () {
      const kv = yield* KeyValueStore.KeyValueStore
      const held = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      let armed = false
      // The store's storage answers the first version read only when told to.
      const slow = KeyValueStore.KeyValueStore.of({
        ...kv,
        get: (name) =>
          kv.get(name).pipe(
            Effect.tap(() => {
              if (!armed || name !== "adeptus:version:counter") return Effect.void
              armed = false
              return Effect.andThen(Deferred.succeed(held, undefined), Deferred.await(release))
            }),
          ),
      })
      const store = yield* Caches.make.pipe(Effect.provideService(KeyValueStore.KeyValueStore, slow))
      const counter = Store.key("counter", Schema.Number)
      yield* store.read(counter.name, {
        staleMillis: 60_000,
        force: false,
        schema: Schema.Number,
        load: Effect.succeed(0),
      })
      armed = true
      const first = yield* Effect.forkChild(store.update(counter, (n) => n + 1))
      yield* Deferred.await(held)
      const second = yield* Effect.forkChild(store.update(counter, (n) => n + 1))
      yield* Effect.yieldNow
      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(first)
      yield* Fiber.join(second)
      expect(Option.getOrNull(store.peek(counter.name))?.data).toBe(2)
    }),
  ))

// Data of two types under one key was a route's own `key` with a `persist.data` each;
// a route's data that is kept is now a query's entry, whose key is its query's name and
// arguments: two of another type never share one.
it("routes whose data are queries of other types never share an entry", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      class Count extends Query.Service<Count>()("test/shared-keys/Count", {
        success: Schema.Number,
        staleTime: "1 minute",
      }) {}
      class Label extends Query.Service<Label>()("test/shared-keys/Label", {
        success: Schema.String,
        staleTime: "1 minute",
      }) {}
      const count = Route.define({ id: "count", query: () => Route.query(Count, {}), persist: true })
      const label = Route.define({ id: "label", query: () => Route.query(Label, {}), persist: true })
      const router = yield* Router.make({
        routes: Route.tree([
          { path: "/count", route: count },
          { path: "/label", route: label },
        ]),
      }).pipe(
        Effect.provide(
          yield* Layer.build(
            Layer.mergeAll(
              Count.toLayer(() => Effect.succeed(123)),
              Label.toLayer(() => Effect.succeed("one two three")),
            ),
          ),
        ),
      )
      yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Ready"))
      yield* router.navigate("/label")
      const screen = router.snapshot().screen
      expect(screen._tag === "Ready" && screen.routeId === "label" && screen.data).toBe("one two three")
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.merge(layerMemory, headless)),
      Effect.provide(Navigation.layerMemory("https://app.test/count")),
    ),
  ))
