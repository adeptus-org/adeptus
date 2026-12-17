import { Deferred, Effect, Exit, Fiber, Layer, Match, Option, PubSub, Ref, Schema } from "effect"
import { KeyValueStore } from "effect/persistence"
import { TestClock } from "effect/testing"
import { expect, it } from "@effect/vitest"
import { Query, Route } from "../../src"
import { Store } from "../../src/advanced"
import * as Cache from "../../src/cache"
import { revalidation } from "../../src/core/loads/Revalidation"
import { Loads } from "../../src/core/loads/Loads"
import * as Navigation from "../../src/navigation"
import { Testing } from "../../src/testing"
import { App, Page } from "../../src/web"

const refresh = <A, E, R>(job: Effect.Effect<A, E, R>) =>
  Effect.flatMap(Loads, (loads) => job.pipe(revalidation(loads.current())(true)))

const policies = [
  { name: "none", cache: Cache.none },
  { name: "memory", cache: Cache.memory },
  { name: "storage", cache: Cache.storage(KeyValueStore.layerMemory) },
  { name: "atomic", cache: Cache.atomic(Cache.atomicMemory) },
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
    expect(yield* item.get({})).toBe(4)
    const store = yield* Store.fromPorts
    yield* store.rotate("other")
    expect(yield* item.get({})).toBe(5)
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

it.effect.each(policies)("$name: sequential projections retry a failed input during a save", ({ cache }) =>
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
    expect((yield* router.state).screen).toMatchObject({ data: ["failure 1", "failure 2"] })
    yield* router.act(page, "save", "/")
    yield* settle
    expect(yield* Ref.get(calls)).toBe(4)
  }),
)

it.effect.each(policies)("$name: a fallback leaves the next projection free to read again", ({ cache }) =>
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
      const release = yield* Deferred.make<void>()
      const unrelated = yield* Ref.make(0)
      const common = Query.define("coherence/shared", {
        success: Schema.Number,
        staleTime: "1 hour",
        fetch: () =>
          Effect.andThen(
            Ref.update(reads, (n) => n + 1),
            Ref.get(shared).pipe(Effect.tap((value) => (value === 2 ? Deferred.await(release) : Effect.void))),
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
      expect(yield* Ref.get(reads)).toBe(1)
      yield* Deferred.succeed(release, undefined)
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
        staleTime: "1 hour",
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
        staleTime: "1 hour",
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

it.effect.each(policies.flatMap((policy) => [true, false].map((writerFirst) => ({ ...policy, writerFirst }))))(
  "$name: a shared projection revalidates its inputs with writerFirst=$writerFirst",
  ({ cache, writerFirst }) =>
    Effect.gen(function* () {
      const db = yield* Ref.make(0)
      const reads = yield* Ref.make(0)
      const release = yield* Deferred.make<void>()
      const stock = Query.define("coherence/hidden-stock", {
        success: Schema.Number,
        staleTime: "1 hour",
        fetch: () =>
          Effect.andThen(
            Ref.update(reads, (n) => n + 1),
            Ref.get(db).pipe(Effect.tap((value) => (value === 2 ? Deferred.await(release) : Effect.void))),
          ),
      })
      const summary = Query.define("coherence/summary", {
        success: Schema.Number,
        staleTime: "1 hour",
        fetch: () => Effect.orDie(stock.get({})),
      })
      const page = Page.define({
        path: "/",
        query: () => Route.query(summary, {}),
        actions: ({ action }) => ({ save: action({ run: () => Ref.set(db, 2), optimistic: () => 1 }) }),
        view,
      })
      const services = Layer.succeedContext(yield* Layer.build(Store.ports(cache)))
      const app = App.define({ pages: [page] })
      const first = yield* Testing.router(app, { services })
      const second = yield* Testing.router(app, { services })
      yield* Ref.set(reads, 0)
      yield* (writerFirst ? first : second).act(page, "save", "/")
      yield* settle
      expect(yield* Ref.get(reads)).toBe(1)
      yield* Deferred.succeed(release, undefined)
      yield* settle
      expect((yield* first.state).screen).toMatchObject({ data: 2 })
      expect((yield* second.state).screen).toMatchObject({ data: 2 })
      expect(yield* Ref.get(reads)).toBe(1)
    }),
)

it.effect.each(policies)("$name: the page and its resource share a failed refresh without retrying", ({ cache }) =>
  Effect.gen(function* () {
    const calls = yield* Ref.make(0)
    const saving = yield* Ref.make(false)
    const item = Query.define("coherence/page-resource", {
      success: Schema.Number,
      error: Schema.String,
      fetch: () =>
        Effect.gen(function* () {
          if (!(yield* Ref.get(saving))) return 1
          if ((yield* Ref.updateAndGet(calls, (n) => n + 1)) === 1) return yield* Effect.fail("offline")
          return 2
        }),
    })
    const page = Page.define({
      path: "/",
      query: () => Route.query(item, {}),
      resources: () => ({ same: Route.query(item, {}) }),
      actions: ({ action }) => ({ save: action({ run: () => Ref.set(saving, true) }) }),
      view,
    })
    const router = yield* Testing.router(App.define({ pages: [page] }), { services: Store.ports(cache) })
    yield* settle
    yield* router.act(page, "save", "/")
    yield* settle
    expect(yield* Ref.get(calls)).toBe(1)
    expect((yield* router.state).screen).toMatchObject({
      data: 1,
      resources: { same: { _tag: "Failed", error: { error: "offline" } } },
    })
  }),
)

it.effect("Back restores a persisted resource while an empty page refreshes", () =>
  Effect.gen(function* () {
    const calls = yield* Ref.make(0)
    const note = Query.define("coherence/history-note", {
      success: Schema.String,
      fetch: () =>
        Effect.gen(function* () {
          if ((yield* Ref.updateAndGet(calls, (n) => n + 1)) > 1) return yield* Effect.never
          return "hello"
        }),
    })
    const page = Page.define({
      path: "/",
      persist: true,
      resources: () => ({ note: Route.query(note, {}) }),
      view,
    })
    const other = Page.define({ path: "/other", view })
    const ports = yield* Layer.build(Store.ports(Cache.none))
    const store = yield* Effect.provide(Store.fromPorts, ports)
    const key = yield* note.keyOfEffect({})
    const router = yield* Testing.router(App.define({ pages: [page, other] }), {
      services: Layer.succeedContext(ports),
    })
    yield* settle
    yield* router.navigate("/other")
    expect(Option.isNone(store.peek(key))).toBe(true)
    yield* router.back
    yield* settle
    expect(Option.isNone(store.peek(key))).toBe(true)
    expect(yield* store.holds(key)).toBe(false)
    expect(yield* Ref.get(calls)).toBe(2)
    expect((yield* router.state).screen).toMatchObject({ resources: { note: { _tag: "Ready", value: "hello" } } })
  }),
)

it.effect.each(policies.slice(1))(
  "$name: a deep refresh supersedes an in-flight read that reused fresh inputs",
  ({ cache }) =>
    Effect.gen(function* () {
      const started = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const db = yield* Ref.make(1)
      const input = Query.define("coherence/shallow-input", {
        success: Schema.Number,
        staleTime: "1 hour",
        fetch: () => Ref.get(db),
      })
      const summary = Query.define("coherence/shallow-summary", {
        success: Schema.Number,
        fetch: () =>
          Effect.gen(function* () {
            const value = yield* Effect.orDie(input.get({}))
            if (value === 1) {
              yield* Deferred.succeed(started, undefined)
              yield* Deferred.await(release)
            }
            return value
          }),
      })
      yield* input.get({})
      yield* Ref.set(db, 2)
      const reads = revalidation((yield* Loads).current())
      const observer = yield* Effect.forkChild(summary.get({}).pipe(reads(false)))
      yield* Deferred.await(started)
      const writer = yield* Effect.forkChild(summary.get({}).pipe(reads(true)))
      yield* settle
      yield* Deferred.succeed(release, undefined)
      expect(yield* Fiber.join(writer)).toBe(2)
      expect(yield* Fiber.join(observer)).toBe(2)
    }).pipe(Effect.provide(Store.ports(cache))),
)

it.effect.each([true, false])(
  "Back restores a resource of an Effect loader only for the same arguments (changed=$0)",
  (changed) =>
    Effect.gen(function* () {
      const current = yield* Ref.make(1)
      const calls = yield* Ref.make(0)
      const note = Query.define("coherence/history-args", {
        args: { id: Schema.Number },
        success: Schema.Number,
        fetch: ({ id }) =>
          Effect.gen(function* () {
            if ((yield* Ref.updateAndGet(calls, (n) => n + 1)) > 1) return yield* Effect.never
            return id
          }),
      })
      const page = Page.define({
        path: "/",
        load: () => Ref.get(current),
        persist: true,
        resources: ({ data }) => ({ note: Route.query(note, { id: data }) }),
        view,
      })
      const other = Page.define({ path: "/other", view })
      const router = yield* Testing.router(App.define({ pages: [page, other] }), { services: Store.ports(Cache.none) })
      yield* settle
      yield* router.navigate("/other")
      if (changed) yield* Ref.set(current, 2)
      yield* router.back
      yield* settle
      expect((yield* router.state).screen).toMatchObject({
        data: changed ? 2 : 1,
        resources: { note: changed ? { _tag: "Loading" } : { _tag: "Ready", value: 1 } },
      })
    }),
)

it.effect.each(policies)("$name: retrying a composed query after a save reruns its failed input", ({ cache }) =>
  Effect.gen(function* () {
    const calls = yield* Ref.make(0)
    const attempts = yield* Ref.make(0)
    const item = Query.define("retry/item", {
      success: Schema.Number,
      error: Schema.String,
      fetch: () =>
        Effect.gen(function* () {
          const n = yield* Ref.updateAndGet(calls, (n) => n + 1)
          if (n === 1) return yield* Effect.fail("offline")
          return n
        }),
    })
    const summary = Query.define("retry/summary", {
      success: Schema.Number,
      error: Schema.String,
      fetch: () =>
        Effect.andThen(
          Ref.update(attempts, (n) => n + 1),
          item.get({}).pipe(Effect.mapError(String)),
        ),
    })
    const page = Page.define({
      path: "/",
      load: () => Effect.retry(summary.get({}), { times: 2 }).pipe(Effect.orElseSucceed(() => -1)),
      actions: ({ action }) => ({ save: action({ run: () => Effect.void }) }),
      view,
    })
    const router = yield* Testing.router(App.define({ pages: [page] }), { services: Store.ports(cache) })
    yield* Ref.set(calls, 0)
    yield* Ref.set(attempts, 0)
    yield* router.act(page, "save", "/")
    yield* settle
    expect(yield* Ref.get(attempts)).toBe(2)
    expect(yield* Ref.get(calls)).toBe(2)
    expect((yield* router.state).screen).toMatchObject({ data: 2 })
  }),
)

it.effect("targeting a query revalidates both the loader input and the resource without a cache", () =>
  Effect.gen(function* () {
    const modes = yield* Ref.make<ReadonlyArray<RequestCache>>([])
    const item = Query.define("target/item", {
      success: Schema.Number,
      fetch: (_, { cache }) =>
        Effect.as(
          Ref.update(modes, (seen) => [...seen, cache]),
          cache === "no-cache" ? 2 : 0,
        ),
    })
    const page = Page.define({
      path: "/",
      load: () => item.get({}),
      resources: () => ({ same: Route.query(item, {}) }),
      actions: ({ action }) => ({ save: action({ run: () => Effect.void, invalidates: () => [item] }) }),
      view,
    })
    const router = yield* Testing.router(App.define({ pages: [page] }), { services: Store.ports(Cache.none) })
    yield* settle
    yield* Ref.set(modes, [])
    yield* router.act(page, "save", "/")
    yield* settle
    expect(yield* Ref.get(modes)).toEqual(["no-cache", "no-cache"])
    expect((yield* router.state).screen).toMatchObject({ data: 2, resources: { same: { value: 2 } } })
  }),
)

it.effect.each(policies)("$name: independent saves can join a nested producer started after both writes", ({ cache }) =>
  Effect.gen(function* () {
    const services = Layer.succeedContext(yield* Layer.build(Store.ports(cache)))
    const active = yield* Ref.make(false)
    const calls = yield* Ref.make(0)
    const waiting = yield* Deferred.make<void>()
    const proceed = yield* Deferred.make<void>()
    const fetching = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    const item = Query.define("overlap/item", {
      success: Schema.Number,
      fetch: () =>
        Effect.gen(function* () {
          const n = yield* Ref.updateAndGet(calls, (n) => n + 1)
          yield* Deferred.succeed(fetching, undefined)
          yield* Deferred.await(release)
          return n
        }),
    })
    const page = (path: "/a" | "/b") =>
      Page.define({
        path,
        load: () =>
          Effect.gen(function* () {
            if (!(yield* Ref.get(active))) return 0
            if (path === "/a") {
              yield* Deferred.succeed(waiting, undefined)
              yield* Deferred.await(proceed)
            }
            return yield* item.get({})
          }),
        actions: ({ action }) => ({ save: action({ run: () => Ref.set(active, true) }) }),
        view,
      })
    const a = page("/a")
    const b = page("/b")
    const first = yield* Testing.router(App.define({ pages: [a] }), { services, url: "/a" })
    const second = yield* Testing.router(App.define({ pages: [b] }), { services, url: "/b" })
    yield* first.act(a, "save", "/a")
    yield* Deferred.await(waiting)
    yield* second.act(b, "save", "/b")
    yield* Deferred.await(fetching)
    yield* Deferred.succeed(proceed, undefined)
    yield* settle
    yield* Deferred.succeed(release, undefined)
    yield* settle
    expect(yield* Ref.get(calls)).toBe(1)
    expect((yield* first.state).screen).toMatchObject({ data: 1 })
    expect((yield* second.state).screen).toMatchObject({ data: 1 })
  }),
)

it.effect.each(policies)("$name: overlapping advanced reads share a producer without a query owner", ({ cache }) =>
  Effect.gen(function* () {
    const services = Layer.succeedContext(yield* Layer.build(Store.ports(cache)))
    const store = yield* Store.fromPorts.pipe(Effect.provide(services))
    const key = Store.key("advanced", Schema.Number)
    const calls = yield* Ref.make(0)
    const release = yield* Deferred.make<void>()
    const one = store
      .read(key.name, {
        schema: Schema.Number,
        force: true,
        staleMillis: 60000,
        load: Ref.updateAndGet(calls, (n) => n + 1).pipe(Effect.tap(() => Deferred.await(release))),
      })
      .pipe(Effect.map((answer) => answer.data))
    const pair = Effect.all([one, one], { concurrency: "unbounded" })
    const pending = yield* Effect.forkChild(pair.pipe(refresh, Effect.provide(services)))
    yield* settle
    expect(yield* Ref.get(calls)).toBe(1)
    yield* Deferred.succeed(release, undefined)
    expect(yield* Fiber.join(pending)).toEqual([1, 1])
  }),
)

it.effect("a history resource without a key cannot supply a newly loaded page", () =>
  Effect.gen(function* () {
    const memory = yield* Navigation.makeMemory("https://app.test/", {
      activation: "reload",
      state: {
        adeptus: {
          data: { href: "/", key: "query:old:{}", value: 1, usableUntil: null },
          resources: { note: { value: "note for 1", usableUntil: null } },
        },
      },
    })
    const note = Query.define("history/unkeyed", {
      args: { id: Schema.Number },
      success: Schema.String,
      fetch: () => Effect.never,
    })
    const page = Page.define({
      path: "/",
      persist: true,
      load: () => Effect.succeed(2),
      resources: ({ data }) => ({ note: Route.query(note, { id: data }) }),
      view,
    })
    const services = Layer.merge(Store.ports(Cache.none), Layer.succeed(Navigation.Navigation, memory.backend))
    const router = yield* Testing.router(App.define({ pages: [page] }), { services })
    yield* settle
    expect((yield* router.state).screen).toMatchObject({ data: 2, resources: { note: { _tag: "Loading" } } })
  }),
)

it.effect.each(policies.slice(1))("$name: a fresh shallow validation cannot satisfy a deeper read", ({ cache }) =>
  Effect.gen(function* () {
    const value = yield* Ref.make(1)
    const item = Query.define("depth/item", {
      success: Schema.Number,
      staleTime: "1 hour",
      fetch: () => Ref.get(value),
    })
    const summary = Query.define("depth/summary", {
      success: Schema.Number,
      staleTime: "1 hour",
      fetch: () => Effect.orDie(item.get({})),
    })
    yield* item.get({})
    yield* Ref.set(value, 2)
    const reads = revalidation((yield* Loads).current())
    const key = yield* summary.keyOfEffect({})
    expect(yield* summary.get({}).pipe(reads(false, new Set([key])))).toBe(1)
    expect(yield* summary.get({}).pipe(reads(true))).toBe(2)
  }).pipe(Effect.provide(Store.ports(cache))),
)

it.effect.each(policies)("$name: a forced read cannot inherit an ordinary in-flight request", ({ cache }) =>
  Effect.gen(function* () {
    const store = yield* Store.fromPorts
    const key = Store.key("request-mode", Schema.String)
    const started = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    const options = { schema: Schema.String, staleMillis: 60000 }
    const ordinary = yield* Effect.forkChild(
      store.read(key.name, {
        ...options,
        force: false,
        load: Effect.andThen(Deferred.succeed(started, undefined), Effect.as(Deferred.await(release), "old")),
      }),
    )
    yield* Deferred.await(started)
    const forced = yield* Effect.forkChild(
      store.read(key.name, {
        ...options,
        force: true,
        load: Effect.succeed("validated"),
      }),
    )
    yield* settle
    yield* Deferred.succeed(release, undefined)
    expect((yield* Fiber.join(forced)).data).toBe("validated")
    expect((yield* Fiber.join(ordinary)).data).toBe("validated")
  }).pipe(Effect.provide(Store.ports(cache))),
)

it.effect.each(policies.slice(1))(
  "$name: finishing a layout cannot replay a page read over a newer store write",
  ({ cache }) =>
    Effect.gen(function* () {
      const services = Layer.succeedContext(yield* Layer.build(Store.ports(cache)))
      const store = yield* Store.fromPorts.pipe(Effect.provide(services))
      const release = yield* Deferred.make<void>()
      const value = yield* Ref.make(1)
      const item = Query.define("coherence/delayed-layout", {
        success: Schema.Number,
        staleTime: "1 hour",
        fetch: () => Ref.get(value),
      })
      const key = yield* item.keyOfEffect({})
      const page = Page.define({
        path: "/",
        query: () => Route.query(item, {}),
        resources: () => ({ same: Route.query(item, {}) }),
        actions: ({ action }) => ({ save: action({ run: () => Ref.set(value, 2) }) }),
        view,
      })
      const layout = App.layout({
        path: "/",
        pages: [page],
        load: () =>
          Effect.flatMap(Ref.get(value), (n) => (n === 2 ? Effect.as(Deferred.await(release), 2) : Effect.succeed(1))),
        view: (_, ui) => ui.el("div", {}, ui.outlet()),
      })
      const router = yield* Testing.router(App.define({ pages: [layout] }), { services })
      yield* settle
      yield* router.act(page, "save", "/")
      yield* settle
      expect((yield* router.state).screen).toMatchObject({ data: 2 })
      yield* store.set(Store.key(key, Schema.Number), 3)
      yield* settle
      const latest = { data: 3, resources: { same: { value: 3 } } }
      expect((yield* router.state).screen).toMatchObject(latest)
      yield* Deferred.succeed(release, undefined)
      yield* settle
      expect((yield* router.state).screen).toMatchObject(latest)
    }),
)

it.effect.each(policies)(
  "$name: a new pair of resource bindings shares one read and the next save reads again",
  ({ cache }) =>
    Effect.gen(function* () {
      const id = yield* Ref.make(1)
      const calls = yield* Ref.make(0)
      const item = Query.define("coherence/rebound", {
        args: { id: Schema.Number },
        success: Schema.Number,
        staleTime: "1 hour",
        fetch: ({ id }) => (id === 1 ? Effect.succeed(0) : Ref.updateAndGet(calls, (count) => count + 1)),
      })
      const page = Page.define({
        path: "/",
        load: () => Ref.get(id),
        resources: ({ data }) => ({
          first: Route.query(item, { id: data }),
          second: Route.query(item, { id: data }),
        }),
        actions: ({ action }) => ({ save: action({ run: () => Ref.set(id, 2) }) }),
        view,
      })
      const router = yield* Testing.router(App.define({ pages: [page] }), { services: Store.ports(cache) })
      yield* settle
      for (const value of [1, 2]) {
        yield* router.act(page, "save", "/")
        yield* settle
        expect(yield* Ref.get(calls)).toBe(value)
        expect((yield* router.state).screen).toMatchObject({
          data: 2,
          resources: { first: { value }, second: { value } },
        })
      }
    }),
)

it.effect("a resource declared after a completed layout read cannot reuse that read with Cache.none", () =>
  Effect.gen(function* () {
    const fetched = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    const calls = yield* Ref.make(0)
    const item = Query.define("coherence/late-resource", {
      success: Schema.Number,
      fetch: () => Ref.updateAndGet(calls, (n) => n + 1).pipe(Effect.tap(() => Deferred.succeed(fetched, undefined))),
    })
    const resources = () => ({ item: Route.query(item, {}) })
    const page = Page.define({ path: "/", load: () => Deferred.await(release), resources, view })
    const layout = App.layout({
      path: "/",
      pages: [page],
      load: () => Effect.void,
      resources,
      view: (_, ui) => ui.el("div", {}, ui.outlet()),
    })
    const opening = yield* Effect.forkChild(
      Testing.router(App.define({ pages: [layout] }), { services: Store.ports(Cache.none) }),
    )
    yield* Deferred.await(fetched)
    yield* settle
    yield* Deferred.succeed(release, undefined)
    const router = yield* Fiber.join(opening)
    yield* settle
    expect(yield* Ref.get(calls)).toBe(2)
    expect((yield* router.state).screen).toMatchObject({
      layouts: [{ resources: { item: { value: 1 } } }],
      resources: { item: { value: 2 } },
    })
  }),
)

it.effect.each(
  policies.flatMap((policy) =>
    (policy.cache === Cache.none ? ["expire"] : ["expire", "set"]).map((change) => ({ ...policy, change })),
  ),
)("$name: $change reaches a recovered query's successful input during the same save", ({ cache, change }) =>
  Effect.gen(function* () {
    const count = yield* Ref.make(0)
    const tag = Query.tag("inventory")
    const stock = Query.define("stock", {
      success: Schema.Number,
      tags: () => [tag],
      staleTime: "1 hour",
      fetch: () => Ref.get(count),
    })
    const detail = Query.define("detail", {
      success: Schema.Number,
      error: Schema.String,
      fetch: () =>
        Effect.filterOrFail(
          Effect.orDie(stock.get({})),
          (n) => n > 1,
          () => "missing",
        ),
    })
    const main = Query.define("main", {
      success: Schema.Number,
      staleTime: "1 hour",
      fetch: () => Effect.orElseSucceed(detail.get({}), () => -1),
    })
    const services = Layer.succeedContext(yield* Layer.build(Store.ports(cache)))
    const store = yield* Store.fromPorts.pipe(Effect.provide(services))
    const saved = yield* Ref.make(false)
    const page = Page.define({
      path: "/",
      load: () =>
        Effect.gen(function* () {
          if (!(yield* Ref.get(saved))) return []
          const first = yield* main.get({})
          if (first === -1) {
            yield* Ref.set(count, 2)
            if (change === "set") yield* store.set(Store.key(yield* stock.keyOfEffect({}), Schema.Number), 2)
            else yield* store.expire([tag])
          }
          return [first, yield* main.get({})]
        }),
      actions: ({ action }) => ({ save: action({ run: () => Ref.set(saved, true) }) }),
      view,
    })
    const router = yield* Testing.router(App.define({ pages: [page] }), { services })
    yield* router.act(page, "save", "/")
    yield* settle
    expect((yield* router.state).screen).toMatchObject({ data: [2, 2] })
  }),
)

it.effect.each(policies)("$name: recovering a private failure cannot make its result reusable", ({ cache }) =>
  Effect.gen(function* () {
    const attempts = yield* Ref.make(0)
    const privateRead = Query.define("private", {
      success: Schema.Number,
      error: Schema.Number,
      fetch: (_, ctx) =>
        Effect.gen(function* () {
          ctx.respond(new Headers({ "cache-control": "no-store" }))
          return yield* Effect.fail(yield* Ref.updateAndGet(attempts, (n) => n + 1))
        }),
    })
    const projection = Query.define("private/derived", {
      success: Schema.Number,
      staleTime: "1 hour",
      fetch: () => Effect.orElseSucceed(privateRead.get({}), () => -1),
    })
    yield* projection.get({})
    yield* projection.get({})
    expect(yield* Ref.get(attempts)).toBe(2)
  }).pipe(Effect.provide(Store.ports(cache))),
)

it.effect.each(policies)("$name: a recovered second sample of a key does not invalidate its own parent", ({ cache }) =>
  Effect.gen(function* () {
    const calls = yield* Ref.make(0)
    const input = Query.define("sample", {
      success: Schema.Number,
      staleTime: 0,
      fetch: () => Ref.updateAndGet(calls, (n) => n + 1),
    })
    const failure = Query.define("sample/failed", {
      success: Schema.Number,
      error: Schema.String,
      fetch: () => Effect.andThen(Effect.orDie(input.get({})), Effect.fail("offline")),
    })
    const outer = Query.define("sample/parent", {
      success: Schema.Number,
      fetch: () =>
        Effect.gen(function* () {
          const first = yield* Effect.orDie(input.get({}))
          yield* Effect.orElseSucceed(failure.get({}), () => 0)
          return first
        }),
    })
    yield* outer.get({})
    expect(yield* Ref.get(calls)).toBe(2)
  }).pipe(Effect.provide(Store.ports(cache))),
)

it.effect.each([
  ...["memory", "storage"].flatMap((name) => ["set", "update"].map((method) => ({ name, method }))),
  { name: "another storage session", method: "set" },
])("$name: Store.$method on a failed input retires its fallback in the same refresh", ({ name, method }) =>
  Effect.gen(function* () {
    const storage = Layer.succeedContext(yield* Layer.build(KeyValueStore.layerMemory))
    const ports = () => Layer.build(Store.ports(name === "memory" ? Cache.memory : Cache.storage(storage)))
    const reader = yield* ports()
    const store = yield* Store.fromPorts.pipe(
      Effect.provide(name === "another storage session" ? yield* ports() : reader),
    )
    const db = yield* Ref.make(0)
    const input = Query.define("recovery/direct", {
      success: Schema.Number,
      error: Schema.String,
      fetch: () =>
        Effect.filterOrFail(
          Ref.get(db),
          (n) => n > 0,
          () => "missing",
        ),
    })
    const projection = Query.define("recovery/projection", {
      success: Schema.Number,
      staleTime: "1 hour",
      fetch: () => Effect.orElseSucceed(input.get({}), () => -1),
    })
    yield* Effect.gen(function* () {
      const key = Store.key(yield* input.keyOfEffect({}), Schema.Number)
      if (method === "update") yield* store.set(key, 0)
      expect(yield* projection.get({})).toBe(-1)
      yield* Ref.set(db, 2)
      // An unchanged dependency still permits reuse within this refresh.
      expect(yield* projection.get({})).toBe(-1)
      if (method === "update") yield* store.update(key, () => 2)
      else yield* store.set(key, 2)
      expect(yield* projection.get({})).toBe(2)
    }).pipe(refresh, Effect.provide(reader))
  }),
)
