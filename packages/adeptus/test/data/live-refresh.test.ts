// A live feed can report changes faster than a read answers. `refresh` lets each answer
// reach the screen and reads once more after it, while a write still rejects older answers.
import { Context, Effect, Fiber, Layer, Option, PubSub, Ref, Schema, type Scope } from "effect"
import { KeyValueStore } from "effect/persistence"
import { TestClock } from "effect/testing"
import { expect, it } from "@effect/vitest"
import { Query, Route } from "../../src"
import { Store } from "../../src/advanced"
import * as Cache from "../../src/cache"
import { Cache as CachePort } from "../../src/core/cache/CachePort"
import { ExpiryOrigin, originOf } from "../../src/core/cache/Invalidation"
import { Testing } from "../../src/testing"
import { App, Page } from "../../src/web"

const caches = [
  { name: "none", ports: Store.none },
  { name: "memory", ports: Store.ports(Cache.memory) },
  { name: "storage", ports: Store.ports(Cache.storage(KeyValueStore.layerMemory)) },
  { name: "atomic", ports: Store.ports(Cache.atomic(Cache.atomicMemory)) },
]
const settle = TestClock.adjust("1 millis")
const view = (_: unknown, ui: Page.TemplateUI) => ui.el("p", {})

/** A server value, and how its reads went. Each read answers with the value it began with. */
const server = (millis: number) =>
  Effect.gen(function* () {
    const value = yield* Ref.make(1)
    const running = yield* Ref.make(0)
    const seen = yield* Ref.make({ started: 0, stopped: 0, most: 0 })
    const request = Effect.gen(function* () {
      const read = yield* Ref.get(value)
      const now = yield* Ref.updateAndGet(running, (n) => n + 1)
      yield* Ref.update(seen, (s) => ({ ...s, started: s.started + 1, most: Math.max(s.most, now) }))
      yield* Effect.sleep(millis).pipe(
        Effect.onInterrupt(() => Ref.update(seen, (s) => ({ ...s, stopped: s.stopped + 1 }))),
        Effect.ensuring(Ref.update(running, (n) => n - 1)),
      )
      return read
    })
    return { value, seen, request }
  })

const open = Effect.fnUntraced(function* <A, E>(
  start: (services: Layer.Layer<Store.Ports>) => Effect.Effect<A, E, Scope.Scope>,
  ports: Layer.Layer<Store.Ports>,
) {
  const services = Layer.succeedContext(yield* Layer.build(ports))
  const starting = yield* Effect.forkChild(start(services))
  yield* TestClock.adjust("5 seconds")
  return { router: yield* Fiber.join(starting), services }
})

it.effect.each(caches)("$name: the screen follows a feed faster than its reads", ({ ports }) =>
  Effect.gen(function* () {
    const { value, seen, request } = yield* server(700)
    const query = Query.define("live/board", { success: Schema.Number, staleTime: "1 hour", fetch: () => request })
    const page = Page.define({ path: "/", query: () => Route.query(query, {}), view })
    const { router, services } = yield* open(
      (services) => Testing.router(App.define({ pages: [page] }), { services }),
      ports,
    )
    yield* Ref.set(seen, { started: 0, stopped: 0, most: 0 })

    const shown: Array<unknown> = []
    for (let event = 2; event <= 11; event++) {
      yield* Ref.set(value, event)
      yield* query.refresh({}).pipe(Effect.provide(services))
      yield* TestClock.adjust("500 millis")
      const { screen } = yield* router.state
      shown.push(screen._tag === "Ready" ? screen.data : screen._tag)
    }
    // It moves while the events keep coming, never backwards.
    expect(new Set(shown).size).toBeGreaterThan(4)
    expect(shown).toEqual([...shown].sort((a, b) => Number(a) - Number(b)))
    yield* TestClock.adjust("2 seconds")
    expect((yield* router.state).screen).toMatchObject({ data: 11 })
    expect(yield* Ref.get(seen)).toMatchObject({ stopped: 0, most: 1 })
    // Quiet again: nothing reads after the last change is shown.
    const { started } = yield* Ref.get(seen)
    yield* TestClock.adjust("10 seconds")
    expect((yield* Ref.get(seen)).started).toBe(started)
  }),
)

it.effect.each(caches)("$name: a burst during one read is one more read", ({ ports }) =>
  Effect.gen(function* () {
    const { value, seen, request } = yield* server(700)
    const query = Query.define("live/burst", { success: Schema.Number, staleTime: "1 hour", fetch: () => request })
    const page = Page.define({ path: "/", query: () => Route.query(query, {}), view })
    const { router, services } = yield* open(
      (services) => Testing.router(App.define({ pages: [page] }), { services }),
      ports,
    )
    yield* query.refresh({}).pipe(Effect.provide(services))
    yield* settle
    yield* Ref.set(seen, { started: 0, stopped: 0, most: 0 })
    yield* Ref.set(value, 2)
    yield* Effect.replicateEffect(Effect.andThen(query.refresh({}), query.refreshAll), 5).pipe(Effect.provide(services))
    yield* TestClock.adjust("700 millis")
    yield* TestClock.adjust("700 millis")
    yield* settle
    expect((yield* router.state).screen).toMatchObject({ data: 2 })
    expect(yield* Ref.get(seen)).toMatchObject({ started: 1, stopped: 0 })
  }),
)

it.effect.each(caches)("$name: a composed query advances while a feed refreshes its input", ({ ports }) =>
  Effect.gen(function* () {
    const { value, request } = yield* server(10)
    const input = Query.define("live/input", { success: Schema.Number, staleTime: "1 hour", fetch: () => request })
    const summary = Query.define("live/summary", {
      success: Schema.Number,
      staleTime: "1 hour",
      fetch: () => Effect.orDie(input.get({})).pipe(Effect.tap(() => Effect.sleep("700 millis"))),
    })
    const page = Page.define({ path: "/", query: () => Route.query(summary, {}), view })
    const { router, services } = yield* open(
      (services) => Testing.router(App.define({ pages: [page] }), { services }),
      ports,
    )
    for (let event = 2; event <= 11; event++) {
      yield* Ref.set(value, event)
      yield* input.refresh({}).pipe(Effect.provide(services))
      yield* TestClock.adjust("500 millis")
    }
    const { screen } = yield* router.state
    expect(screen._tag === "Ready" && Number(screen.data)).toBeGreaterThan(5)
    yield* TestClock.adjust("3 seconds")
    expect((yield* router.state).screen).toMatchObject({ data: 11 })
  }),
)

it.effect.each(caches)("$name: refreshAll reads each visible entry at its own pace", ({ ports }) =>
  Effect.gen(function* () {
    const value = yield* Ref.make(1)
    const query = Query.define("live/thread", {
      args: { millis: Schema.Number },
      success: Schema.Number,
      staleTime: "1 hour",
      fetch: ({ millis }) => Effect.tap(Ref.get(value), () => Effect.sleep(millis)),
    })
    const page = Page.define({
      path: "/",
      resources: () => ({ fast: Route.query(query, { millis: 100 }), slow: Route.query(query, { millis: 1800 }) }),
      view,
    })
    const { router, services } = yield* open(
      (services) => Testing.router(App.define({ pages: [page] }), { services }),
      ports,
    )
    // Read once and off screen: the feed makes it old too.
    const hidden = query.get({ millis: 1 }).pipe(Effect.provide(services))
    const first = yield* Effect.forkChild(hidden)
    yield* settle
    expect(yield* Fiber.join(first)).toBe(1)
    for (let event = 2; event <= 9; event++) {
      yield* Ref.set(value, event)
      yield* query.refreshAll.pipe(Effect.provide(services))
      yield* TestClock.adjust("500 millis")
      // The slow read never holds the fast one back.
      const { screen } = yield* router.state
      expect(screen).toMatchObject({ resources: { fast: { value: event } } })
    }
    const { screen } = yield* router.state
    expect(screen).not.toMatchObject({ resources: { slow: { value: 1 } } })
    yield* TestClock.adjust("4 seconds")
    expect((yield* router.state).screen).toMatchObject({ resources: { fast: { value: 9 }, slow: { value: 9 } } })
    const again = yield* Effect.forkChild(hidden)
    yield* settle
    expect(yield* Fiber.join(again)).toBe(9)
  }),
)

it.effect.each(caches)("$name: a write rejects the feed's older answer and its waiting hint", ({ ports }) =>
  Effect.gen(function* () {
    const { value, seen, request } = yield* server(700)
    const query = Query.define("live/write", { success: Schema.Number, staleTime: "1 hour", fetch: () => request })
    const page = Page.define({ path: "/", query: () => Route.query(query, {}), view })
    const { router, services } = yield* open(
      (services) => Testing.router(App.define({ pages: [page] }), { services }),
      ports,
    )
    yield* Ref.set(value, 2)
    yield* query.refresh({}).pipe(Effect.provide(services))
    yield* TestClock.adjust("300 millis")
    yield* query.refresh({}).pipe(Effect.provide(services))
    yield* Ref.set(seen, { started: 0, stopped: 0, most: 0 })

    yield* Ref.set(value, 3)
    yield* query.invalidate({}).pipe(Effect.provide(services))
    yield* TestClock.adjust("500 millis")
    expect((yield* router.state).screen).toMatchObject({ data: 1 })
    yield* TestClock.adjust("201 millis")
    expect((yield* router.state).screen).toMatchObject({ data: 3 })
    yield* TestClock.adjust("5 seconds")
    expect(yield* Ref.get(seen)).toMatchObject({ started: 1, stopped: 1 })

    yield* Ref.set(value, 4)
    yield* query.refresh({}).pipe(Effect.provide(services))
    yield* TestClock.adjust("701 millis")
    expect((yield* router.state).screen).toMatchObject({ data: 4 })
  }),
)

it.effect.each(caches)("$name: a failed read keeps the screen, says so, and frees the waiting hint", ({ ports }) =>
  Effect.gen(function* () {
    const answer = yield* Ref.make<Effect.Effect<number, string>>(Effect.succeed(7))
    const query = Query.define("live/broken", {
      success: Schema.Number,
      error: Schema.String,
      staleTime: "1 hour",
      fetch: () => Effect.flatMap(Ref.get(answer), (one) => Effect.andThen(Effect.sleep("700 millis"), one)),
    })
    const page = Page.define({ path: "/", query: () => Route.query(query, {}), view })
    const { router, services } = yield* open(
      (services) => Testing.router(App.define({ pages: [page] }), { services }),
      ports,
    )
    const refresh = query.refresh({}).pipe(Effect.provide(services))
    yield* Ref.set(answer, Effect.fail("down"))
    yield* refresh
    yield* TestClock.adjust("701 millis")
    expect((yield* router.state).screen).toMatchObject({ data: 7, refreshError: { error: "down" } })

    yield* refresh
    yield* TestClock.adjust("100 millis")
    yield* refresh
    yield* Ref.set(answer, Effect.succeed(8))
    // The first fails, and nobody asks again: the hint that waited reads the recovery.
    yield* TestClock.adjust("650 millis")
    expect((yield* router.state).screen).toMatchObject({ data: 7 })
    yield* TestClock.adjust("700 millis")
    expect((yield* router.state).screen).toMatchObject({ data: 8, refreshError: undefined })
  }),
)

it.effect.each(caches)("$name: a navigation to a page the feed refreshes still arrives", ({ ports }) =>
  Effect.gen(function* () {
    const { value, request } = yield* server(700)
    const query = Query.define("live/next", { success: Schema.Number, staleTime: "1 hour", fetch: () => request })
    const home = Page.define({ path: "/", view })
    const board = Page.define({ path: "/board", query: () => Route.query(query, {}), view })
    const { router, services } = yield* open(
      (services) => Testing.router(App.define({ pages: [home, board] }), { services }),
      ports,
    )
    const going = yield* Effect.forkChild(router.navigate("/board"))
    for (let event = 2; event <= 5; event++) {
      yield* TestClock.adjust("300 millis")
      yield* Ref.set(value, event)
      yield* query.refresh({}).pipe(Effect.provide(services))
    }
    // Four hints in 1.2 seconds: the first answer opened the page.
    yield* settle
    expect((yield* router.state).screen).toMatchObject({ _tag: "Ready", href: "/board" })
    yield* TestClock.adjust("3 seconds")
    yield* Fiber.join(going)
    expect((yield* router.state).screen).toMatchObject({ data: 5 })
  }),
)

it.effect.each(caches)("$name: a hint left waiting ends with its session", ({ ports }) =>
  Effect.gen(function* () {
    const { seen, request } = yield* server(700)
    const query = Query.define("live/session", { success: Schema.Number, staleTime: "1 hour", fetch: () => request })
    const services = Layer.succeedContext(yield* Layer.build(ports))
    const store = yield* Store.fromPorts.pipe(Effect.provide(services))
    yield* Effect.forkChild(query.get({}).pipe(Effect.provide(services)))
    yield* settle
    yield* query.refresh({}).pipe(Effect.provide(services))
    yield* store.rotate("someone else")
    const told = yield* store.expirations
    yield* TestClock.adjust("5 seconds")
    expect(yield* PubSub.takeUpTo(told, Infinity)).toEqual([])
    expect(yield* Ref.get(seen)).toMatchObject({ started: 1, stopped: 1 })
  }),
)

it.effect.each(caches)("$name: a rejected write leaves the feed's hint waiting", ({ ports }) =>
  Effect.gen(function* () {
    const { value, request } = yield* server(700)
    const query = Query.define("live/rejected", { success: Schema.Number, staleTime: "1 hour", fetch: () => request })
    const page = Page.define({ path: "/", query: () => Route.query(query, {}), view })
    const rejects = yield* Ref.make(false)
    const rejecting = Layer.effectContext(
      Effect.map(Layer.build(ports), (built) => {
        const cache = Context.get(built, CachePort)
        const expire = (names: ReadonlyArray<string>) =>
          Effect.flatMap(Ref.get(rejects), (no) => (no ? Effect.succeedNone : cache.mutations.expire(names)))
        return Context.add(built, CachePort, {
          ...cache,
          mutations: { ...cache.mutations, expire },
          expire: (names) =>
            Effect.map(
              Effect.orDie(expire(names)),
              Option.getOrElse(() => []),
            ),
        })
      }),
    )
    const { router, services } = yield* open(
      (services) => Testing.router(App.define({ pages: [page] }), { services }),
      rejecting,
    )
    yield* Ref.set(value, 2)
    yield* query.refresh({}).pipe(Effect.provide(services))
    yield* TestClock.adjust("300 millis")
    yield* Ref.set(value, 3)
    yield* query.refresh({}).pipe(Effect.provide(services))
    yield* Ref.set(rejects, true)
    yield* query.invalidate({}).pipe(Effect.provide(services))
    yield* Ref.set(rejects, false)
    yield* TestClock.adjust("3 seconds")
    expect((yield* router.state).screen).toMatchObject({ data: 3 })
  }),
)

it.effect.each(caches)("$name: a hint that waited belongs to no caller's write", ({ ports }) =>
  Effect.gen(function* () {
    const { request } = yield* server(700)
    const define = (name: string) => Query.define(name, { success: Schema.Number, fetch: () => request })
    const [first, second] = [define("live/first"), define("live/second")]
    const services = Layer.succeedContext(yield* Layer.build(ports))
    const told = yield* Effect.flatMap(Store.fromPorts, (store) => store.expirations).pipe(Effect.provide(services))
    yield* Effect.forkChild(
      Effect.all([first.get({}), second.get({})], { concurrency: 2 }).pipe(Effect.provide(services)),
    )
    yield* settle
    yield* first.refresh({}).pipe(Effect.provideService(ExpiryOrigin, {}), Effect.provide(services))
    yield* second.refresh({}).pipe(Effect.provide(services))
    yield* TestClock.adjust("2 seconds")
    const events = yield* PubSub.takeUpTo(told, Infinity)
    expect(events.flatMap(({ requested }) => requested ?? []).sort()).toEqual([first.keyOf({}), second.keyOf({})])
    expect(events.map((event) => Option.fromUndefinedOr(originOf(event)))).toEqual(events.map(() => Option.none()))
  }),
)
