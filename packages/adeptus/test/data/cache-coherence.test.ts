import { Deferred, Effect, Exit, Fiber, Layer, Match, Option, PubSub, Ref, Schema } from "effect"
import { KeyValueStore } from "effect/persistence"
import { TestClock } from "effect/testing"
import { expect, it } from "@effect/vitest"
import { Query, Route } from "../../src"
import { Store } from "../../src/advanced"
import * as Cache from "../../src/cache"
import { batch, ForceInput } from "../../src/core/store/Batch"
import { Loads } from "../../src/core/loads/Loads"
import { Testing } from "../../src/testing"
import { App, Page } from "../../src/web"

const refresh = <A, E, R>(job: Effect.Effect<A, E, R>) =>
  Effect.flatMap(Loads, (loads) =>
    job.pipe(
      batch(loads.current()),
      Effect.provideService(ForceInput, () => true),
    ),
  )

const policies = [
  { name: "none", cache: Cache.none },
  { name: "memory", cache: Cache.memory },
  { name: "storage", cache: Cache.storage(KeyValueStore.layerMemory) },
]
const settle = TestClock.adjust("1 millis")
const view = (_: unknown, ui: Page.TemplateUI) => ui.el("p", {})

it.effect.each(policies)("$name: a retry cannot reuse an input invalidated during the previous attempt", ({ cache }) =>
  Effect.gen(function* () {
    const observed = yield* Deferred.make<void>()
    const resume = yield* Deferred.make<void>()
    const db = yield* Ref.make(0)
    const item = Query.define("coherence/stock", { success: Schema.Number, fetch: () => Ref.get(db) })
    const page = Page.define({
      path: "/",
      // This dependency is discovered for the first time during revalidation.
      load: () =>
        Effect.flatMap(
          Ref.get(db),
          Match.type<number>().pipe(
            Match.when(0, () => Effect.succeed(0)),
            Match.orElse(() =>
              item.get({}).pipe(
                Effect.tap(() => Deferred.succeed(observed, undefined)),
                Effect.tap(() => Deferred.await(resume)),
              ),
            ),
          ),
        ),
      actions: ({ action }) => ({
        first: action({ run: () => Ref.set(db, 1) }),
        second: action({ run: () => Ref.set(db, 2), invalidates: () => [item] }),
      }),
      view,
    })
    const services = Layer.succeedContext(yield* Layer.build(Store.ports(cache)))
    const router = yield* Testing.router(App.define({ pages: [page] }), { services })
    const store = yield* Store.fromPorts.pipe(Effect.provide(services))
    yield* router.act(page, "first", "/")
    yield* Deferred.await(observed)
    yield* router.act(page, "second", "/")
    // Another screen releases its retention before the parent registers this new input.
    yield* Effect.scoped(store.retainWhile(() => false))
    yield* Deferred.succeed(resume, undefined)
    yield* settle
    expect((yield* router.state).screen).toMatchObject({ data: 2 })
  }),
)

it.effect.each(policies)("$name: expiring a parent also expires a displayed child key", ({ cache }) =>
  Effect.gen(function* () {
    const count = yield* Ref.make(0)
    const page = Page.define({
      path: "/",
      load: { key: () => "list#summary", run: () => Ref.updateAndGet(count, (n) => n + 1) },
      view,
    })
    const services = Layer.succeedContext(yield* Layer.build(Store.ports(cache)))
    const router = yield* Testing.router(App.define({ pages: [page] }), { services })
    const store = yield* Store.fromPorts.pipe(Effect.provide(services))
    expect(yield* store.dependentsOf?.(["list"]) ?? Effect.succeed([])).toContain("list#summary")
    yield* store.expire(["list"])
    yield* settle
    expect((yield* router.state).screen).toMatchObject({ data: 2 })
  }),
)

it.effect.each(policies)(
  "$name: expire returns direct matches and publishes their full dependency graph",
  ({ cache }) =>
    Effect.gen(function* () {
      const store = yield* Store.fromPorts
      const tag = Query.tag("coherence/items")
      const child = Query.define("coherence/item", {
        success: Schema.Number,
        tags: () => [tag],
        fetch: () => Effect.succeed(1),
      })
      const parent = Query.define("coherence/total", {
        success: Schema.Number,
        fetch: () => Effect.orDie(child.get({})),
      })
      yield* parent.get({})
      const childKey = yield* child.keyOfEffect({})
      const parentKey = yield* parent.keyOfEffect({})
      const events = yield* store.expirations
      expect(yield* store.expire([tag])).toEqual([childKey])
      expect(new Set((yield* PubSub.take(events)).keys)).toEqual(new Set([tag, childKey, parentKey]))
    }).pipe(Effect.provide(Store.ports(cache))),
)

it.effect.each(policies)("$name: invalidating a query family retires a failed first observation", ({ cache }) =>
  Effect.gen(function* () {
    const count = yield* Ref.make(0)
    const input = Query.define("coherence/missing", {
      success: Schema.Number,
      error: Schema.String,
      fetch: () =>
        Effect.flatMap(
          Ref.updateAndGet(count, (n) => n + 1),
          (n) => Effect.fail(`failure ${n}`),
        ),
    })
    const project = (name: string) =>
      Query.define(name, {
        success: Schema.String,
        fetch: () => Effect.match(input.get({}), { onSuccess: String, onFailure: String }),
      })
    expect(yield* project("coherence/a").get({})).toBe("failure 1")
    yield* input.invalidateAll
    expect(yield* project("coherence/b").get({})).toBe("failure 2")
  }).pipe(refresh, Effect.provide(Store.ports(cache))),
)

it.effect.each(policies)("$name: defects and interrupted producers leave the next read free to run", ({ cache }) =>
  Effect.gen(function* () {
    const started = yield* Deferred.make<void>()
    const count = yield* Ref.make(0)
    const item = Query.define("coherence/stopped", {
      success: Schema.Number,
      fetch: () =>
        Effect.flatMap(
          Ref.updateAndGet(count, (n) => n + 1),
          Match.type<number>().pipe(
            Match.when(1, () => Effect.die("defect")),
            Match.when(2, () => Effect.andThen(Deferred.succeed(started, undefined), Effect.never)),
            Match.orElse((n) => Effect.succeed(n)),
          ),
        ),
    })
    expect(Exit.hasDies(yield* Effect.exit(item.get({})))).toBe(true)
    const reading = yield* Effect.forkChild(item.get({}))
    yield* Deferred.await(started)
    yield* Fiber.interrupt(reading)
    expect(yield* item.get({})).toBe(3)
    expect(yield* item.get({})).toBe(3)
    const store = yield* Store.fromPorts
    yield* store.rotate("other")
    expect(yield* item.get({})).toBe(4)
  }).pipe(refresh, Effect.provide(Store.ports(cache))),
)

it.effect.each(policies)(
  "$name: invalidating a private read in flight retries without granting retention",
  ({ cache }) =>
    Effect.gen(function* () {
      const store = yield* Store.fromPorts
      const key = Store.key("list#private", Schema.Number)
      const attempts = yield* Ref.make(0)
      const load = Ref.updateAndGet(attempts, (n) => n + 1).pipe(
        Effect.tap((n) => Effect.when(store.expire(["list"]), Effect.succeed(n === 1))),
      )
      const read = store.read(key.name, {
        schema: Schema.Number,
        force: false,
        staleMillis: 60_000,
        load,
        freshness: () => Option.some({ freshFor: 0, staleFor: 0, keep: false }),
      })
      expect(yield* read).toMatchObject({ data: 2, storable: false, keep: false, lifetime: Store.spent })
      expect(store.peek(key.name)).toEqual(Option.none())
      expect((yield* read).data).toBe(3)
    }).pipe(Effect.provide(Store.ports(cache))),
)

it.effect.each(policies)("$name: two projections observe one typed failure during a save", ({ cache }) =>
  Effect.gen(function* () {
    const calls = yield* Ref.make(0)
    const input = Query.define("coherence/input", {
      success: Schema.Number,
      error: Schema.String,
      fetch: () =>
        Effect.flatMap(
          Ref.updateAndGet(calls, (n) => n + 1),
          (n) => Effect.fail(`failure ${n}`),
        ),
    })
    const projection = (name: string) =>
      Query.define(name, {
        success: Schema.String,
        fetch: () => input.get({}).pipe(Effect.match({ onFailure: String, onSuccess: String })),
      })
    const left = projection("coherence/left")
    const right = projection("coherence/right")
    const page = Page.define({
      path: "/",
      load: () => Effect.all([left.get({}), right.get({})]),
      actions: ({ action }) => ({ save: action({ run: () => Effect.void }) }),
      view,
    })
    const router = yield* Testing.router(App.define({ pages: [page] }), { services: Store.ports(cache) })
    yield* Ref.set(calls, 0)
    yield* router.act(page, "save", "/")
    yield* settle
    expect((yield* router.state).screen).toMatchObject({ data: ["failure 1", "failure 1"] })
    yield* router.act(page, "save", "/")
    yield* settle
    expect(yield* Ref.get(calls)).toBe(2)
  }),
)

it.effect.each(policies)("$name: a reader can explicitly retry a failure it received from a sibling", ({ cache }) =>
  Effect.gen(function* () {
    const attempts = yield* Ref.make(0)
    const input = Query.define("coherence/retry", {
      staleTime: "1 hour",
      success: Schema.String,
      error: Schema.String,
      fetch: () =>
        Effect.flatMap(
          Ref.updateAndGet(attempts, (n) => n + 1),
          (n) =>
            Effect.filterOrFail(
              Effect.succeed("ready"),
              () => n > 1,
              () => "offline",
            ),
        ),
    })
    const first = Query.define("coherence/retry/first", {
      staleTime: "1 hour",
      success: Schema.String,
      fetch: () => Effect.catch(input.get({}), () => Effect.succeed("fallback")),
    })
    const second = Query.define("coherence/retry/second", {
      staleTime: "1 hour",
      success: Schema.String,
      fetch: () => Effect.orDie(Effect.retry(input.get({}), { times: 1 })),
    })
    const page = Page.define({
      path: "/",
      load: () => Effect.all([first.get({}), second.get({})]),
      actions: ({ action }) => ({ save: action({ run: () => Effect.void }) }),
      view,
    })
    const router = yield* Testing.router(App.define({ pages: [page] }), { services: Store.ports(cache) })
    yield* Ref.set(attempts, 0)
    yield* router.act(page, "save", "/")
    yield* settle
    expect(yield* Ref.get(attempts)).toBe(2)
    expect((yield* router.state).screen).toMatchObject({ data: ["fallback", "ready"] })
  }),
)

it.effect.each(policies)("$name: every joiner can retry a shared failure", ({ cache }) =>
  Effect.gen(function* () {
    const attempts = yield* Ref.make(0)
    const input = Query.define("coherence/shared-retry", {
      success: Schema.Number,
      error: Schema.String,
      fetch: () =>
        Effect.flatMap(
          Ref.updateAndGet(attempts, (n) => n + 1),
          (n) =>
            Effect.filterOrFail(
              Effect.delay(Effect.succeed(n), "1 millis"),
              () => n > 1,
              () => "offline",
            ),
        ),
    })
    const project = (name: string) =>
      Query.define(name, {
        success: Schema.Number,
        fetch: () =>
          Effect.retry(input.get({}).pipe(Effect.tapError(() => Effect.sleep("1 millis"))), { times: 1 }).pipe(
            Effect.orElseSucceed(() => -1),
          ),
      })
    const reads = yield* Effect.forkChild(
      Effect.all([project("coherence/one").get({}), project("coherence/two").get({})], { concurrency: "unbounded" }),
    )
    yield* TestClock.adjust("3 millis")
    expect(yield* Fiber.join(reads)).toEqual([2, 2])
    expect(yield* Ref.get(attempts)).toBe(2)
  }).pipe(refresh, Effect.provide(Store.ports(cache))),
)

it.effect.each(policies)(
  "$name: another router shares the changed key, not the originating screen refresh",
  ({ cache }) =>
    Effect.gen(function* () {
      const shared = yield* Ref.make(0)
      const reads = yield* Ref.make(0)
      const unrelated = yield* Ref.make(0)
      const common = Query.define("coherence/shared", {
        success: Schema.Number,
        staleTime: "1 hour",
        fetch: () =>
          Effect.andThen(
            Ref.update(reads, (n) => n + 1),
            Ref.get(shared),
          ),
      })
      const writer = Page.define({
        path: "/",
        query: () => Route.query(common, {}),
        actions: ({ action }) => ({
          save: action({ run: () => Ref.set(shared, 2), optimistic: () => 1 }),
        }),
        view,
      })
      const reader = Page.define({
        path: "/",
        load: () => Ref.updateAndGet(unrelated, (n) => n + 1),
        resources: () => ({ common: Route.query(common, {}) }),
        view,
      })
      const services = Layer.succeedContext(yield* Layer.build(Store.ports(cache)))
      const a = yield* Testing.router(App.define({ pages: [writer] }), { services })
      const b = yield* Testing.router(App.define({ pages: [reader] }), { services })
      yield* settle
      yield* Ref.set(reads, 0)
      yield* a.act(writer, "save", "/")
      yield* settle
      expect((yield* a.state).screen).toMatchObject({ data: 2 })
      expect((yield* b.state).screen).toMatchObject({ data: 1, resources: { common: { value: 2 } } })
      expect(yield* Ref.get(reads)).toBe(1)
    }),
)

it.effect("a cold writer can invalidate a family between two reads of the same refresh", () =>
  Effect.gen(function* () {
    const storage = Layer.succeedContext(yield* Layer.build(KeyValueStore.layerMemory))
    const ports = () => Layer.build(Store.ports(Cache.storage(storage)))
    const here = yield* ports()
    const elsewhere = yield* ports()
    const value = yield* Ref.make(1)
    const item = Query.define("coherence/cold", {
      success: Schema.Number,
      staleTime: "1 hour",
      fetch: () => Ref.get(value),
    })
    yield* Effect.gen(function* () {
      expect(yield* item.get({})).toBe(1)
      yield* Ref.set(value, 2)
      yield* item.invalidateAll.pipe(Effect.provide(elsewhere))
      expect(yield* item.get({})).toBe(2)
    }).pipe(refresh, Effect.provide(here))
  }),
)

it.effect.each(policies)("$name: a failure stops being shared after its input changes", ({ cache }) =>
  Effect.gen(function* () {
    const value = yield* Ref.make(0)
    const stock = Query.define("coherence/available", { success: Schema.Number, fetch: () => Ref.get(value) })
    const detail = Query.define("coherence/detail", {
      success: Schema.Number,
      error: Schema.String,
      fetch: () =>
        Effect.filterOrFail(
          Effect.orDie(stock.get({})),
          (n) => n > 1,
          () => "missing",
        ),
    })
    const read = (name: string) =>
      Query.define(name, {
        success: Schema.Number,
        fetch: () => Effect.orElseSucceed(detail.get({}), () => -1),
      }).get({})
    expect(yield* read("coherence/first")).toBe(-1)
    yield* Ref.set(value, 2)
    yield* stock.invalidateAll
    expect(yield* read("coherence/second")).toBe(2)
    expect(yield* read("coherence/first")).toBe(2)
  }).pipe(refresh, Effect.provide(Store.ports(cache))),
)

it.effect.each(policies)("$name: invalidating a tag retires a failed first fetch", ({ cache }) =>
  Effect.gen(function* () {
    const tag = Query.tag("coherence/offline")
    const value = yield* Ref.make(0)
    const detail = Query.define("coherence/offline", {
      success: Schema.Number,
      error: Schema.String,
      tags: () => [tag],
      fetch: () =>
        Effect.filterOrFail(
          Ref.get(value),
          (n) => n > 0,
          () => "offline",
        ),
    })
    const read = (name: string) =>
      Query.define(name, {
        success: Schema.Number,
        fetch: () => Effect.orElseSucceed(detail.get({}), () => -1),
      }).get({})
    expect(yield* read("coherence/offline/a")).toBe(-1)
    yield* Ref.set(value, 1)
    yield* (yield* Store.fromPorts).expire([tag])
    expect(yield* read("coherence/offline/b")).toBe(1)
    expect(yield* read("coherence/offline/a")).toBe(1)
  }).pipe(refresh, Effect.provide(Store.ports(cache))),
)

it.effect.each(policies.slice(1))("$name: a remote projection keeps its unrelated fresh input", ({ cache }) =>
  Effect.gen(function* () {
    const stock = yield* Ref.make(0)
    const count = yield* Ref.make(0)
    const common = Query.define("coherence/inventory", {
      success: Schema.Number,
      staleTime: "1 hour",
      fetch: () => Ref.get(stock),
    })
    const price = Query.define("coherence/price", {
      success: Schema.Number,
      staleTime: "1 hour",
      fetch: () => Ref.updateAndGet(count, (n) => n + 1),
    })
    const writer = Page.define({
      path: "/",
      query: () => Route.query(common, {}),
      actions: ({ action }) => ({ save: action({ run: () => Ref.set(stock, 2), optimistic: () => 1 }) }),
      view,
    })
    const reader = Page.define({
      path: "/",
      load: () => Effect.all([common.get({}), price.get({})]),
      view,
    })
    const services = Layer.succeedContext(yield* Layer.build(Store.ports(cache)))
    const a = yield* Testing.router(App.define({ pages: [writer] }), { services })
    const b = yield* Testing.router(App.define({ pages: [reader] }), { services })
    yield* a.act(writer, "save", "/")
    yield* settle
    expect((yield* b.state).screen).toMatchObject({ data: [2, 1] })
    expect(yield* Ref.get(count)).toBe(1)
  }),
)
