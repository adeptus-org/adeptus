// From the Effect audit of 454e357: the store's shared keys.
import { Deferred, Effect, Fiber, Schema, Scope } from "effect"
import { KeyValueStore, Persistence } from "effect/persistence"
import { expect, it } from "vitest"
import { Route, Router } from "../src/router"
import { Navigation, Store } from "../src/router/advanced"

const run = <A>(program: Effect.Effect<A, unknown, Scope.Scope | KeyValueStore.KeyValueStore | Persistence.Persistence>) =>
  Effect.runPromise(Effect.scoped(program.pipe(Effect.provide(Persistence.layerKvs), Effect.provide(KeyValueStore.layerMemory))))

it("two updates of one key, one held at the version, both count", () => run(Effect.gen(function*() {
  const kv = yield* KeyValueStore.KeyValueStore
  const held = yield* Deferred.make<void>()
  const release = yield* Deferred.make<void>()
  let armed = false
  // The store's storage answers the first version read only when told to.
  const slow = KeyValueStore.KeyValueStore.of({ ...kv,
    get: (name) => kv.get(name).pipe(Effect.tap(() => {
      if (!armed || name !== "effect-router:version:counter") return Effect.void
      armed = false
      return Effect.andThen(Deferred.succeed(held, undefined), Deferred.await(release))
    })),
  })
  const store = yield* Store.make.pipe(Effect.provideService(KeyValueStore.KeyValueStore, slow))
  const counter = Store.key<number>("counter")
  yield* store.read(counter, { staleMillis: 60_000, force: false, schema: Schema.Number, load: Effect.succeed(0) })
  armed = true
  const first = yield* Effect.forkChild(store.update(counter, (n) => n + 1))
  yield* Deferred.await(held)
  const second = yield* Effect.forkChild(store.update(counter, (n) => n + 1))
  yield* Effect.yieldNow
  yield* Deferred.succeed(release, undefined)
  yield* Fiber.join(first)
  yield* Fiber.join(second)
  expect(store.peek(counter, Infinity)?.data).toBe(2)
})))

it("a key shared by routes with other schemas never hands one route the other's value", () =>
  Effect.runPromise(Effect.gen(function*() {
    const count = Route.define("/count", {
      id: "count",
      key: () => "shared",
      load: () => Route.output(Schema.Number, Effect.succeed(123)),
      persist: {},
    })
    const label = Route.define("/label", {
      id: "label",
      key: () => "shared",
      load: () => Route.output(Schema.String, Effect.succeed("one two three")),
      persist: {},
    })
    const router = yield* Router.make({ routes: [count, label] })
    yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Ready"))
    yield* router.navigate("/label")
    const screen = router.snapshot().screen
    expect(screen._tag === "Ready" && screen.routeId === "label" && screen.data).toBe("one two three")
  }).pipe(Effect.scoped, Effect.provide(Store.layerMemory), Effect.provide(Navigation.layerMemory("https://app.test/count")))))
