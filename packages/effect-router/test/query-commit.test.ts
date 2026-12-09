import { Deferred, Effect, Exit, Fiber, Option, PubSub, Schema } from "effect"
import type { Scope } from "effect"
import { KeyValueStore, Persistence } from "effect/persistence"
import { TestClock } from "effect/testing"
import { expect, it } from "vitest"
import { Query } from "../src"
import { LoadAttempt } from "../src/core/store/LoadAttempt"
import * as Store from "../src/core/Store"

const part = (name: string, value: number) =>
  Query.define(name, { success: Schema.Number, staleTime: "1 hour", fetch: () => Effect.succeed(value) })
const run = <A>(body: Effect.Effect<A, unknown, Store.Store | Scope.Scope>) =>
  Effect.runPromise(body.pipe(Effect.scoped, Effect.provide(Store.layerMemory)))
const waitFor = (events: PubSub.Subscription<string>, key: string) => Effect.repeat(PubSub.take(events), { until: (next) => next === key })

it("preserves both dependencies of a cached answer when its refresh fails", () => run(Effect.gen(function*() {
  const store = yield* Store.Store
  const left = part("left", 1)
  const right = part("right", 10)
  let offline = false
  const total = Query.define("total", { success: Schema.Number, error: Schema.String, staleTime: "1 hour",
    fetch: () => Effect.gen(function*() {
      const a = yield* Effect.orDie(left.get({}))
      if (offline) return yield* Effect.fail("offline")
      return a + (yield* Effect.orDie(right.get({})))
    }),
  })
  const key = yield* total.keyOfEffect({})
  const a = yield* left.keyOfEffect({})
  const b = yield* right.keyOfEffect({})
  expect(yield* total.get({})).toBe(11)
  offline = true
  expect(yield* Effect.flip(Query.read(total.definition, {}, yield* total.fetcher, { force: true }))).toBe("offline")
  expect(yield* store.dependencies(key)).toEqual([a, b])
  offline = false
  const expired = yield* store.expirations
  yield* store.set(Store.key(b, Schema.Number), 20)
  yield* waitFor(expired, key)
  expect(yield* total.get({})).toBe(21)
})))

it("retries when a child is written between its value read and its parent's observation", () => run(Effect.gen(function*() {
  const store = yield* Store.Store
  const child = part("child", 1)
  const key = yield* child.keyOfEffect({})
  const read = yield* Deferred.make<void>()
  const resume = yield* Deferred.make<void>()
  let attempts = 0
  const parent = Query.define("parent", { success: Schema.Number, staleTime: "1 hour",
    fetch: () => Effect.gen(function*() { attempts++; return yield* Effect.orDie(child.get({})) }),
  })
  expect(yield* child.get({})).toBe(1)
  const observed = Store.Store.of({ ...store, read: (name, options) => store.read(name, options).pipe(
    Effect.tap(() => name === key && attempts === 1
      ? Effect.andThen(Deferred.succeed(read, undefined), Deferred.await(resume)) : Effect.void),
  ) })
  const reader = yield* Effect.forkChild(parent.get({}).pipe(Effect.provideService(Store.Store, observed)))
  yield* Deferred.await(read)
  yield* store.set(Store.key(key, Schema.Number), 2)
  yield* Deferred.succeed(resume, undefined)
  expect(yield* Fiber.join(reader)).toBe(2)
  expect(yield* parent.get({})).toBe(2)
  expect(attempts).toBe(2)
})))

it("discards the dependency report of a load superseded by an application write", () => run(Effect.gen(function*() {
  const store = yield* Store.Store
  const child = part("child", 1)
  const read = yield* Deferred.make<void>()
  const resume = yield* Deferred.make<void>()
  const parent = Query.define("parent", { success: Schema.Number, staleTime: "1 hour",
    fetch: () => Effect.gen(function*() {
      const data = yield* Effect.orDie(child.get({}))
      yield* Deferred.succeed(read, undefined)
      yield* Deferred.await(resume)
      return data
    }),
  })
  const key = yield* parent.keyOfEffect({})
  const reader = yield* Effect.forkChild(parent.get({}))
  yield* Deferred.await(read)
  yield* store.set(Store.key(key, Schema.Number), 3)
  yield* Deferred.succeed(resume, undefined)
  expect(yield* Fiber.join(reader)).toBe(3)
  expect(yield* store.dependencies(key)).toEqual([])
})))

it("returns a no-store result without retaining its old value or dependency graph", () => Effect.runPromise(Effect.gen(function*() {
  const store = yield* Store.Store
  const child = part("child", 1)
  let keep = true
  const parent = Query.define("private", { success: Schema.Number,
    fetch: (_, { respond }) => {
      respond(new Headers({ "cache-control": keep ? "max-age=3600" : "no-store" }))
      return Effect.orDie(child.get({}))
    },
  })
  const key = yield* parent.keyOfEffect({})
  expect(yield* parent.get({})).toBe(1)
  expect(yield* store.dependencies(key)).toEqual([yield* child.keyOfEffect({})])
  keep = false
  const answer = yield* Query.read(parent.definition, {}, yield* parent.fetcher, { force: true })
  expect(answer).toMatchObject({ data: 1, keep: false })
  expect(store.peek(key)).toEqual(Option.none())
  expect(yield* store.dependencies(key)).toEqual([])
  yield* TestClock.adjust("6 minutes")
  expect(store.knows(key)).toBe(false)
  expect(yield* store.dependencies(key)).toEqual([])
}).pipe(Effect.scoped, Effect.provide(Store.layerMemory), Effect.provide(TestClock.layer()))))

it("restores the dependency revisions with a stored value and rejects a stale disk copy", () => Effect.runPromise(Effect.gen(function*() {
  const first = yield* Store.make
  const cold = yield* Store.make
  const child = part("child", 1)
  const parent = Query.define("parent", { success: Schema.Number, staleTime: "1 hour", fetch: () => Effect.orDie(child.get({})) })
  const key = yield* parent.keyOfEffect({})
  const dep = yield* child.keyOfEffect({})
  yield* parent.get({}).pipe(Effect.provideService(Store.Store, first))
  const options = { force: false, staleMillis: 60_000, load: Effect.succeed(9), schema: Schema.Number }
  const restored = yield* cold.read(key, options)
  expect(restored).toMatchObject({ source: "stored", data: 1, version: yield* first.version(key) })
  expect(yield* cold.dependencies(key)).toEqual([dep])
  yield* first.set(Store.key(dep, Schema.Number), 2)
  const next = yield* Store.make
  expect(yield* next.read(key, options)).toMatchObject({ source: "network", data: 9 })
  expect(yield* next.dependencies(key)).toEqual([])
}).pipe(Effect.scoped, Effect.provide(Persistence.layerKvs), Effect.provide(KeyValueStore.layerMemory))))

it("keeps an accepted SSR value and its dependencies together across rotation", () => run(Effect.gen(function*() {
  const store = yield* Store.Store
  yield* store.adopt("page", 1, { schema: Schema.Number, lifetime: { freshFor: 60_000, usableFor: null }, builtFrom: ["a", "b"] })
  const expected = { data: 1, version: yield* store.version("page") }
  const before = yield* Store.inspect(store, "page", expected)
  expect(Option.getOrUndefined(before)).toMatchObject({ data: 1, builtFrom: ["a", "b"] })
  const stale = yield* store.version("page")
  yield* store.set(Store.key("page", Schema.Number), 2)
  expect(yield* store.adopt("page", 1, { lifetime: { freshFor: 60_000, usableFor: null }, ifVersion: stale, builtFrom: ["obsolete"] })).toBe(false)
  expect(yield* store.dependencies("page")).toEqual([])
  expect(yield* Store.inspect(store, "page", expected)).toEqual(Option.none())
  expect(Option.getOrUndefined(before)).toMatchObject({ data: 1, builtFrom: ["a", "b"] })
  const started = yield* Deferred.make<void>()
  const load = yield* Effect.forkChild(store.read("page", { force: true, staleMillis: 60_000, schema: Schema.Number,
    load: Effect.andThen(Deferred.succeed(started, undefined), Effect.never),
  }))
  yield* Deferred.await(started)
  yield* store.rotate("another")
  expect(Exit.isFailure(yield* Fiber.await(load))).toBe(true)
  expect(yield* Store.inspect(store, "page")).toEqual(Option.none())
  expect(yield* store.dependencies("page")).toEqual([])
})))

it("an older Store adapter refuses to serialize an entry written during inspection, even with equal data", () => run(Effect.gen(function*() {
  const store = yield* Store.Store
  const key = Store.key("page", Schema.Number)
  yield* store.set(key, 1)
  const older = Store.Store.of({ ...store, inspect: undefined,
    dependencies: (name) => Effect.andThen(store.set(key, 1), store.dependencies(name)),
  })
  expect(yield* Store.inspect(older, "page")).toEqual(Option.none())
})))

it("removes every transitive dependent before acknowledging a write or tag expiry", () => run(Effect.gen(function*() {
  const store = yield* Store.Store
  let source = 1
  const child = Query.define("child", { success: Schema.Number, staleTime: "1 hour", tags: () => ["prices"], fetch: () => Effect.succeed(source) })
  const parent = Query.define("parent", { success: Schema.Number, staleTime: "1 hour", fetch: () => Effect.orDie(child.get({})) })
  const top = Query.define("top", { success: Schema.Number, staleTime: "1 hour", fetch: () => Effect.orDie(parent.get({})) })
  const p = yield* parent.keyOfEffect({})
  const t = yield* top.keyOfEffect({})
  expect(yield* top.get({})).toBe(1)
  yield* store.set(Store.key(yield* child.keyOfEffect({}), Schema.Number), 2)
  expect(store.peek(p)).toEqual(Option.none())
  expect(store.peek(t)).toEqual(Option.none())
  expect(yield* top.get({})).toBe(2)
  source = 3
  yield* store.expire(["prices"])
  expect(store.peek(p)).toEqual(Option.none())
  expect(store.peek(t)).toEqual(Option.none())
  expect(yield* top.get({})).toBe(3)
})))

it("checks child revisions before handing over a no-store answer", () => run(Effect.gen(function*() {
  const store = yield* Store.Store
  const child = part("child", 1)
  const entered = yield* Deferred.make<void>()
  const released = yield* Deferred.make<void>()
  let count = 0
  const parent = Query.define("secret", { success: Schema.Number, fetch: (_, { respond }) => Effect.gen(function*() {
    respond(new Headers({ "cache-control": "no-store" }))
    const data = yield* Effect.orDie(child.get({}))
    if (++count === 1) {
      yield* Deferred.succeed(entered, undefined)
      yield* Deferred.await(released)
    }
    return data
  }) })
  const result = yield* Effect.forkChild(parent.get({}))
  yield* Deferred.await(entered)
  yield* store.set(Store.key(yield* child.keyOfEffect({}), Schema.Number), 2)
  yield* Deferred.succeed(released, undefined)
  expect(yield* Fiber.join(result)).toBe(2)
  expect(count).toBe(2)
  expect(store.peek(yield* parent.keyOfEffect({}))).toEqual(Option.none())
})))

it("uses the original Store contract when an adapter supplies unversioned answers and owns its loaders", () => run(Effect.gen(function*() {
  const store = yield* Store.Store
  const original = Store.Store.of({ ...store, inspect: undefined,
    read: (name, options) => store.read(name, { ...options, load: Effect.provideService(options.load, LoadAttempt, undefined) }).pipe(
      Effect.map(({ data, source, keep }) => ({ data, source, keep })),
    ),
  })
  const child = part("child", 1)
  const parent = Query.define("parent", { success: Schema.Number, staleTime: "1 hour", fetch: () => Effect.orDie(child.get({})) })
  const p = yield* parent.keyOfEffect({})
  const c = yield* child.keyOfEffect({})
  expect(yield* parent.get({}).pipe(Effect.provideService(Store.Store, original))).toBe(1)
  expect(yield* original.dependencies(p)).toEqual([c])
  yield* original.set(Store.key(c, Schema.Number), 2)
  expect(yield* parent.get({}).pipe(Effect.provideService(Store.Store, original))).toBe(2)
})))

it("an unversioned no-store child answers its parent once without caching it", () => run(Effect.gen(function*() {
  const store = yield* Store.Store
  const original = Store.Store.of({ ...store, read: (key, options) =>
    Effect.map(store.read(key, options), ({ data, source, keep }) => ({ data, source, keep })),
  })
  let calls = 0
  const child = Query.define("private-child", { success: Schema.Number, fetch: (_, { respond }) => {
    respond(new Headers({ "cache-control": "no-store" }))
    return Effect.sync(() => ++calls)
  } })
  const parent = Query.define("parent", { success: Schema.Number, staleTime: "1 hour", fetch: () => Effect.orDie(child.get({})) })
  expect(yield* parent.get({}).pipe(Effect.provideService(Store.Store, original))).toBe(1)
  expect(calls).toBe(1)
  expect(original.peek(yield* parent.keyOfEffect({}))).toEqual(Option.none())
})))

it("rejects a cold grandparent after a child tag was expired before loading either ancestor", () => Effect.runPromise(Effect.gen(function*() {
  const warm = yield* Store.make
  const child = Query.define("child", { success: Schema.Number, staleTime: "1 hour", tags: () => ["pricing"], fetch: () => Effect.succeed(1) })
  const parent = Query.define("parent", { success: Schema.Number, staleTime: "1 hour", fetch: () => Effect.orDie(child.get({})) })
  const top = Query.define("top", { success: Schema.Number, staleTime: "1 hour", fetch: () => Effect.orDie(parent.get({})) })
  expect(yield* top.get({}).pipe(Effect.provideService(Store.Store, warm))).toBe(1)
  const cold = yield* Store.make
  yield* cold.expire(["pricing"])
  const key = yield* top.keyOfEffect({})
  expect(yield* cold.read(key, { force: false, staleMillis: 60_000, schema: Schema.Number, load: Effect.succeed(9) })).toMatchObject({ source: "network", data: 9 })
}).pipe(Effect.scoped, Effect.provide(Persistence.layerKvs), Effect.provide(KeyValueStore.layerMemory))))

it("keeps in-memory dependency revisions when persistent storage refuses writes", () => Effect.runPromise(Effect.gen(function*() {
  const kvs = yield* KeyValueStore.KeyValueStore
  const refused = new KeyValueStore.KeyValueStoreError({ method: "set", message: "quota" })
  const store = yield* Store.make.pipe(Effect.provideService(KeyValueStore.KeyValueStore, KeyValueStore.KeyValueStore.of({
    ...kvs, set: (key, value) => key.includes(":version:") ? Effect.fail(refused) : kvs.set(key, value),
  })))
  const child = part("child", 1)
  let calls = 0
  const parent = Query.define("parent", { success: Schema.Number, staleTime: "1 hour", fetch: () => Effect.gen(function*() {
    calls++
    return yield* Effect.orDie(child.get({}))
  }) })
  expect(yield* parent.get({}).pipe(Effect.provideService(Store.Store, store))).toBe(1)
  expect(calls).toBe(1)
  yield* store.set(Store.key(yield* child.keyOfEffect({}), Schema.Number), 2)
  expect(yield* parent.get({}).pipe(Effect.provideService(Store.Store, store))).toBe(2)
  expect(calls).toBe(2)
}).pipe(Effect.scoped, Effect.provide(Persistence.layerKvs), Effect.provide(KeyValueStore.layerMemory))))

it("does not reuse a derived result when an unversioned child is rewritten with the same scalar before return", () => run(Effect.gen(function*() {
  const store = yield* Store.Store
  const child = part("child", 1)
  const key = yield* child.keyOfEffect({})
  const typed = Store.key(key, Schema.Number)
  expect(yield* child.get({})).toBe(1)
  let change = true
  const original = Store.Store.of({ ...store, read: (name, options) => Effect.gen(function*() {
    const answer = yield* store.read(name, options)
    if (name !== key) return answer
    if (change) {
      change = false
      yield* store.set(typed, 2)
      yield* store.set(typed, 1)
    }
    const { data, source, keep } = answer
    return { data, source, keep }
  }) })
  let loads = 0
  const parent = Query.define("parent", { success: Schema.Number, staleTime: "1 hour", fetch: () => Effect.gen(function*() {
    loads++
    return yield* Effect.orDie(child.get({}))
  }) })
  const read = parent.get({}).pipe(Effect.provideService(Store.Store, original))
  expect(yield* read).toBe(1)
  expect(store.peek(yield* parent.keyOfEffect({}))).toEqual(Option.none())
  expect(yield* read).toBe(1)
  expect(loads).toBe(2)
})))

it("shows the child's optimistic value without reusing it after rollback", () => run(Effect.gen(function*() {
  const store = yield* Store.Store
  const child = part("child", 1)
  const parent = Query.define("parent", { success: Schema.Number, staleTime: "1 hour", fetch: () => Effect.orDie(child.get({})) })
  const c = Store.key(yield* child.keyOfEffect({}), Schema.Number)
  const p = yield* parent.keyOfEffect({})
  expect(yield* parent.get({})).toBe(1)
  const committed = yield* store.version(c.name)
  const change = Option.getOrThrow(yield* store.patch(c, (value) => value + 1))
  expect(yield* parent.get({})).toBe(2)
  expect(store.peek(p)).toEqual(Option.none())
  expect(yield* store.version(c.name)).toBe(committed)
  yield* store.unpatch(c.name, change)
  expect(yield* parent.get({})).toBe(1)
  expect(yield* store.version(c.name)).toBe(committed)
})))

it("follows only the declared query family of a private shipped value while a screen owns it", () => run(Effect.gen(function*() {
  const store = yield* Store.Store
  const page = "private summary"
  let visible = true
  yield* store.retainWhile((key) => visible && key === page)
  const own = Query.define("item:detail", { args: { slug: Schema.String }, success: Schema.Number, fetch: () => Effect.succeed(1) })
  const other = Query.define("item:detail:more", { args: { slug: Schema.String }, success: Schema.Number, fetch: () => Effect.succeed(1) })
  const a = Store.key(yield* own.keyOfEffect({ slug: "x:y" }), Schema.Number)
  const b = Store.key(yield* other.keyOfEffect({ slug: "x:y" }), Schema.Number)
  const events = yield* store.expirations
  const hydrate = Effect.gen(function*() {
    expect(yield* store.revoke(page, yield* store.version(page), { queries: ["item:detail"] })).toBe(true)
  })
  yield* hydrate
  yield* store.set(b, 3)
  expect(yield* PubSub.takeUpTo(events, Infinity)).not.toContain(page)
  yield* store.set(a, 4)
  expect(yield* PubSub.takeUpTo(events, Infinity)).toContain(page)
  yield* hydrate
  yield* store.expire([Query.tagOf("item:detail")])
  expect(yield* PubSub.takeUpTo(events, Infinity)).toContain(page)
  yield* hydrate
  visible = false
  yield* store.set(a, 5)
  expect(yield* PubSub.takeUpTo(events, Infinity)).not.toContain(page)
  visible = true
  yield* store.set(Store.key(page, Schema.Number), 9)
  yield* store.set(a, 6)
  expect(yield* PubSub.takeUpTo(events, Infinity)).not.toContain(page)
})))

it("an interrupted refresh leaves the previous value and its subscriptions intact", () => run(Effect.gen(function*() {
  const store = yield* Store.Store
  const child = part("child", 1)
  const parent = Query.define("parent", { success: Schema.Number, staleTime: "1 hour", fetch: () => Effect.orDie(child.get({})) })
  const p = yield* parent.keyOfEffect({})
  const c = yield* child.keyOfEffect({})
  expect(yield* parent.get({})).toBe(1)
  const entered = yield* Deferred.make<void>()
  const refresh = yield* Effect.forkChild(Query.read(parent.definition, {}, () =>
    Effect.andThen(Deferred.succeed(entered, undefined), Effect.never), { force: true }))
  yield* Deferred.await(entered)
  yield* store.interruptLoads
  expect(Exit.isFailure(yield* Fiber.await(refresh))).toBe(true)
  expect(yield* store.dependencies(p)).toEqual([c])
  yield* store.set(Store.key(c, Schema.Number), 2)
  expect(yield* parent.get({})).toBe(2)
})))
