// A read right after an invalidation and the refresh the router starts behind the screen
// ask for the same thing: one request answers both, never one from before the change.
import { Deferred, Effect, Fiber, Layer, Ref, Schema } from "effect"
import { KeyValueStore } from "effect/persistence"
import { TestClock } from "effect/testing"
import { expect, it } from "@effect/vitest"
import { Query, Route } from "../../src"
import { Store } from "../../src/advanced"
import * as Cache from "../../src/cache"
import { Testing } from "../../src/testing"
import { App, Page } from "../../src/web"

const caches = [
  { name: "memory", cache: Cache.memory },
  { name: "storage", cache: Cache.storage(KeyValueStore.layerMemory) },
  { name: "atomic", cache: Cache.atomic(Cache.atomicMemory) },
]
const settle = TestClock.adjust("1 millis")
const view = (_: unknown, ui: Page.TemplateUI) => ui.el("p", {})

/** A server value whose reads take a second, with what became of each request. */
const server = Effect.gen(function* () {
  const value = yield* Ref.make(1)
  const log = yield* Ref.make<ReadonlyArray<string>>([])
  const note = (entry: string) => Ref.update(log, (all) => [...all, entry])
  const request = Effect.gen(function* () {
    const read = yield* Ref.get(value)
    yield* note(`start ${read}`)
    yield* Effect.sleep("1 second").pipe(Effect.onInterrupt(() => note(`stop ${read}`)))
    return read
  })
  return { value, log, request }
})

const thread = (request: Effect.Effect<number>) =>
  Query.define("sharing/thread", { success: Schema.Number, staleTime: "1 hour", fetch: () => request })

it.effect.each(caches.flatMap((one) => (["one", "all"] as const).map((scope) => ({ ...one, scope }))))(
  "$name: a get right after invalidating $scope shares the request of the screen's refresh",
  ({ cache, scope }) =>
    Effect.gen(function* () {
      const { value, log, request } = yield* server
      const query = thread(request)
      const page = Page.define({ path: "/", query: () => Route.query(query, {}), view })
      const services = Layer.succeedContext(yield* Layer.build(Store.ports(cache)))
      const starting = yield* Effect.forkChild(Testing.router(App.define({ pages: [page] }), { services }))
      yield* TestClock.adjust("1 second")
      const router = yield* Fiber.join(starting)
      yield* Ref.set(log, [])

      yield* Ref.set(value, 2)
      const invalidate = scope === "one" ? query.invalidate({}) : query.invalidateAll
      const reading = yield* Effect.forkChild(Effect.andThen(invalidate, query.get({})).pipe(Effect.provide(services)))
      yield* settle
      yield* TestClock.adjust("1 second")
      expect(yield* Fiber.join(reading)).toBe(2)
      expect((yield* router.state).screen).toMatchObject({ data: 2 })
      expect(yield* Ref.get(log)).toEqual(["start 2"])
    }),
)

it.effect.each(caches)("$name: a read under way when its key is invalidated is never shared", ({ cache }) =>
  Effect.gen(function* () {
    const { value, log, request } = yield* server
    const query = thread(request)
    const page = Page.define({ path: "/", query: () => Route.query(query, {}), view })
    const services = Layer.succeedContext(yield* Layer.build(Store.ports(cache)))
    const starting = yield* Effect.forkChild(Testing.router(App.define({ pages: [page] }), { services }))
    yield* TestClock.adjust("1 second")
    const router = yield* Fiber.join(starting)
    yield* query.invalidate({}).pipe(Effect.provide(services))
    yield* settle
    yield* Ref.set(log, [])

    // The refresh of the first change is still loading when the next two arrive.
    yield* Ref.set(value, 2)
    yield* query.invalidate({}).pipe(Effect.provide(services))
    yield* settle
    yield* Ref.set(value, 3)
    const reading = yield* Effect.forkChild(
      Effect.andThen(query.invalidate({}), query.get({})).pipe(Effect.provide(services)),
    )
    yield* settle
    yield* TestClock.adjust("1 second")
    expect(yield* Fiber.join(reading)).toBe(3)
    expect((yield* router.state).screen).toMatchObject({ data: 3 })
    const requests = yield* Ref.get(log)
    expect(requests.filter((entry) => entry.startsWith("start"))).toEqual(["start 2", "start 3"])
    expect(requests).toContain("stop 2")
  }),
)

it.effect.each(caches)("$name: a composed read after its input is invalidated shares both requests", ({ cache }) =>
  Effect.gen(function* () {
    const { value, log, request } = yield* server
    const input = thread(request)
    const summary = Query.define("sharing/summary", {
      success: Schema.String,
      staleTime: "1 hour",
      fetch: () => Effect.map(Effect.orDie(input.get({})), (n) => `thread ${n}`),
    })
    const page = Page.define({ path: "/", query: () => Route.query(summary, {}), view })
    const services = Layer.succeedContext(yield* Layer.build(Store.ports(cache)))
    const starting = yield* Effect.forkChild(Testing.router(App.define({ pages: [page] }), { services }))
    yield* TestClock.adjust("1 second")
    const router = yield* Fiber.join(starting)
    yield* Ref.set(log, [])

    yield* Ref.set(value, 2)
    const reading = yield* Effect.forkChild(
      Effect.andThen(input.invalidate({}), summary.get({})).pipe(Effect.provide(services)),
    )
    yield* settle
    yield* TestClock.adjust("1 second")
    expect(yield* Fiber.join(reading)).toBe("thread 2")
    expect((yield* router.state).screen).toMatchObject({ data: "thread 2" })
    expect(yield* Ref.get(log)).toEqual(["start 2"])
  }),
)

it.effect.each(caches)(
  "$name: a composed read under way when its input is invalidated starts again at once",
  ({ cache }) =>
    Effect.gen(function* () {
      const value = yield* Ref.make(1)
      const input = thread(Ref.get(value))
      const summary = Query.define("sharing/slow-summary", {
        success: Schema.Number,
        staleTime: "1 minute",
        fetch: () => Effect.orDie(input.get({})).pipe(Effect.tap(() => Effect.sleep("1 second"))),
      })
      const page = Page.define({ path: "/", query: () => Route.query(summary, {}), view })
      const services = Layer.succeedContext(yield* Layer.build(Store.ports(cache)))
      const starting = yield* Effect.forkChild(Testing.router(App.define({ pages: [page] }), { services }))
      yield* TestClock.adjust("1 second")
      const router = yield* Fiber.join(starting)

      // The summary goes stale by its own time and is read again from an input still fresh.
      yield* TestClock.adjust("2 minutes")
      yield* Effect.forkChild(summary.get({}).pipe(Effect.provide(services)))
      yield* TestClock.adjust("500 millis")
      // That read already took the previous input: waiting for it would lose half a second.
      yield* Ref.set(value, 2)
      yield* input.invalidate({}).pipe(Effect.provide(services))
      yield* settle
      yield* TestClock.adjust("1 second")
      yield* settle
      expect((yield* router.state).screen).toMatchObject({ data: 2 })
    }),
)

it.effect.each(caches)(
  "$name: an invalidated input the cache never held is still read past the HTTP cache",
  ({ cache }) =>
    Effect.gen(function* () {
      const started = yield* Deferred.make<void>()
      const composed = yield* Ref.make(false)
      // What an HTTP cache does: a plain request is answered with what it kept from before.
      const input = Query.define("sharing/unseen", {
        success: Schema.String,
        fetch: (_, { cache }) =>
          Deferred.succeed(started, undefined).pipe(
            Effect.andThen(Effect.sleep("1 second")),
            Effect.as(cache === "no-cache" ? "new" : "old"),
          ),
      })
      const summary = Query.define("sharing/discovers", {
        success: Schema.String,
        staleTime: "1 hour",
        fetch: () =>
          Effect.flatMap(Ref.get(composed), (reads) => (reads ? Effect.orDie(input.get({})) : Effect.succeed("none"))),
      })
      const page = Page.define({ path: "/", query: () => Route.query(summary, {}), view })
      const services = Layer.succeedContext(yield* Layer.build(Store.ports(cache)))
      const router = yield* Testing.router(App.define({ pages: [page] }), { services })
      const store = yield* Store.fromPorts.pipe(Effect.provide(services))
      const keys = yield* Effect.all([input.keyOfEffect({}), summary.keyOfEffect({})])

      yield* Ref.set(composed, true)
      const reading = yield* Effect.forkChild(
        Effect.andThen(store.expire(keys), summary.get({})).pipe(Effect.provide(services)),
      )
      yield* Deferred.await(started)
      yield* settle
      yield* TestClock.adjust("1 second")
      yield* TestClock.adjust("1 second")
      yield* Fiber.join(reading)
      expect((yield* router.state).screen).toMatchObject({ data: "new" })
    }),
)
