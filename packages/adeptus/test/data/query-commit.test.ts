import { Context, Deferred, Effect, Exit, Fiber, Option, PubSub, Schema } from "effect"
import type { Scope } from "effect"
import { KeyValueStore, Persistence } from "effect/persistence"
import { TestClock } from "effect/testing"
import { expect, it } from "vitest"
import { Query } from "../../src"
import { tagOf } from "../../src/core/query/Key"
import { read } from "../../src/core/query/Read"
import * as Store from "../../src/core/store/Store"
import { dependenciesOf } from "../support/inspect"
import type { ExpiryBatch } from "../../src/core/cache/CacheContract"
import * as Cache from "../../src/core/cache/Cache"
import * as Loads from "../../src/core/loads/Loads"
import { sessions } from "../support/caches"
import * as Caches from "../../src/cache"
import { layerMemory } from "../support/defaults"

const part = (name: string, value: number) =>
  Query.define(name, { success: Schema.Number, staleTime: "1 hour", fetch: () => Effect.succeed(value) })
const run = <A>(body: Effect.Effect<A, unknown, Store.Store | Store.Ports | Scope.Scope>) =>
  Effect.runPromise(body.pipe(Effect.scoped, Effect.provide(layerMemory)))
/** The keys every expiry told of since the last time it was asked. */
const expiredKeys = (events: PubSub.Subscription<ExpiryBatch>) =>
  Effect.map(PubSub.takeUpTo(events, Infinity), (batches) => batches.flatMap((batch) => batch.keys))
const waitFor = (events: PubSub.Subscription<ExpiryBatch>, key: string) =>
  Effect.repeat(PubSub.take(events), { until: (next) => next.keys.includes(key) })

it("preserves both dependencies of a cached answer when its refresh fails", () =>
  run(
    Effect.gen(function* () {
      const store = yield* Store.Store
      const left = part("left", 1)
      const right = part("right", 10)
      let offline = false
      const total = Query.define("total", {
        success: Schema.Number,
        error: Schema.String,
        staleTime: "1 hour",
        fetch: () =>
          Effect.gen(function* () {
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
      expect(yield* Effect.flip(read(total.definition, {}, yield* total.fetcher, { force: true }))).toBe("offline")
      expect(yield* dependenciesOf(store, key)).toEqual([a, b])
      offline = false
      const expired = yield* store.expirations
      yield* store.set(Store.key(b, Schema.Number), 20)
      yield* waitFor(expired, key)
      expect(yield* total.get({})).toBe(21)
    }),
  ))

it("retries when a child is written between its value read and its parent's observation", () =>
  run(
    Effect.gen(function* () {
      const store = yield* Store.Store
      const child = part("child", 1)
      const key = yield* child.keyOfEffect({})
      const read = yield* Deferred.make<void>()
      const resume = yield* Deferred.make<void>()
      let attempts = 0
      const parent = Query.define("parent", {
        success: Schema.Number,
        staleTime: "1 hour",
        fetch: () =>
          Effect.gen(function* () {
            attempts++
            return yield* Effect.orDie(child.get({}))
          }),
      })
      expect(yield* child.get({})).toBe(1)
      const ports = Store.context(store)
      const observed = Store.over(
        sessions((session) => ({
          ...session,
          lookup: (name, options, loading) =>
            session.lookup(name, options, loading).pipe(
              Effect.tap(() =>
                Effect.when(
                  Effect.andThen(Deferred.succeed(read, undefined), Deferred.await(resume)),
                  Effect.sync(() => name === key && attempts === 1),
                ),
              ),
            ),
        }))(Context.get(ports, Cache.Cache)),
        Context.get(ports, Loads.Loads),
      )
      const reader = yield* Effect.forkChild(parent.get({}).pipe(Store.provide(observed)))
      yield* Deferred.await(read)
      yield* store.set(Store.key(key, Schema.Number), 2)
      yield* Deferred.succeed(resume, undefined)
      expect(yield* Fiber.join(reader)).toBe(2)
      expect(yield* parent.get({})).toBe(2)
      expect(attempts).toBe(2)
    }),
  ))

it("discards the dependency report of a load superseded by an application write", () =>
  run(
    Effect.gen(function* () {
      const store = yield* Store.Store
      const child = part("child", 1)
      const read = yield* Deferred.make<void>()
      const resume = yield* Deferred.make<void>()
      const parent = Query.define("parent", {
        success: Schema.Number,
        staleTime: "1 hour",
        fetch: () =>
          Effect.gen(function* () {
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
      expect(yield* dependenciesOf(store, key)).toEqual([])
    }),
  ))

it("returns a no-store result without retaining its old value or dependency graph", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* Store.Store
      const child = part("child", 1)
      let keep = true
      const parent = Query.define("private", {
        success: Schema.Number,
        fetch: (_, { respond }) => {
          respond(new Headers({ "cache-control": keep ? "max-age=3600" : "no-store" }))
          return Effect.orDie(child.get({}))
        },
      })
      const key = yield* parent.keyOfEffect({})
      expect(yield* parent.get({})).toBe(1)
      expect(yield* dependenciesOf(store, key)).toEqual([yield* child.keyOfEffect({})])
      keep = false
      const answer = yield* read(parent.definition, {}, yield* parent.fetcher, { force: true })
      expect(answer).toMatchObject({ data: 1, keep: false })
      expect(store.peek(key)).toEqual(Option.none())
      expect(yield* dependenciesOf(store, key)).toEqual([])
      yield* TestClock.adjust("6 minutes")
      expect(store.knows(key)).toBe(false)
      expect(yield* dependenciesOf(store, key)).toEqual([])
    }).pipe(Effect.scoped, Effect.provide(layerMemory), Effect.provide(TestClock.layer())),
  ))

it("restores the dependency revisions with a stored value and rejects a stale disk copy", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const first = yield* Caches.make
      const cold = yield* Caches.make
      const child = part("child", 1)
      const parent = Query.define("parent", {
        success: Schema.Number,
        staleTime: "1 hour",
        fetch: () => Effect.orDie(child.get({})),
      })
      const key = yield* parent.keyOfEffect({})
      const dep = yield* child.keyOfEffect({})
      yield* parent.get({}).pipe(Store.provide(first))
      const options = { force: false, staleMillis: 60_000, load: Effect.succeed(9), schema: Schema.Number }
      const restored = yield* cold.read(key, options)
      expect(restored).toMatchObject({ source: "stored", data: 1, version: yield* first.version(key) })
      expect(yield* dependenciesOf(cold, key)).toEqual([dep])
      yield* first.set(Store.key(dep, Schema.Number), 2)
      const next = yield* Caches.make
      expect(yield* next.read(key, options)).toMatchObject({ source: "network", data: 9 })
      expect(yield* dependenciesOf(next, key)).toEqual([])
    }).pipe(Effect.scoped, Effect.provide(Persistence.layerKvs), Effect.provide(KeyValueStore.layerMemory)),
  ))

it("keeps an accepted SSR value and its dependencies together across rotation", () =>
  run(
    Effect.gen(function* () {
      const store = yield* Store.Store
      const held = { staleMillis: 60_000, force: false, schema: Schema.Number, load: Effect.die("held") }
      const page = Store.key("page", Schema.Number)
      yield* store.adopt(page.name, 1, {
        schema: Schema.Number,
        lifetime: { freshFor: 60_000, usableFor: null },
        builtFrom: ["a", "b"],
      })
      expect(yield* store.read(page.name, held)).toMatchObject({ data: 1, builtFrom: ["a", "b"] })
      const stale = yield* store.version(page.name)
      yield* store.set(page, 2)
      expect(
        yield* store.adopt(page.name, 1, {
          lifetime: { freshFor: 60_000, usableFor: null },
          ifVersion: stale,
          builtFrom: ["obsolete"],
        }),
      ).toBe(false)
      expect(yield* dependenciesOf(store, page.name)).toEqual([])
      expect(yield* store.read(page.name, held)).toMatchObject({ data: 2, builtFrom: [] })
      const started = yield* Deferred.make<void>()
      const load = yield* Effect.forkChild(
        store.read(page.name, {
          force: true,
          staleMillis: 60_000,
          schema: Schema.Number,
          load: Effect.andThen(Deferred.succeed(started, undefined), Effect.never),
        }),
      )
      yield* Deferred.await(started)
      yield* store.rotate("another")
      expect(Exit.isFailure(yield* Fiber.await(load))).toBe(true)
      expect(store.peek(page.name)).toEqual(Option.none())
      expect(yield* dependenciesOf(store, page.name)).toEqual([])
    }),
  ))

it("removes every transitive dependent before acknowledging a write or tag expiry", () =>
  run(
    Effect.gen(function* () {
      const store = yield* Store.Store
      let source = 1
      const pricesTag = Query.tag("prices")
      const child = Query.define("child", {
        success: Schema.Number,
        staleTime: "1 hour",
        tags: () => [pricesTag],
        fetch: () => Effect.succeed(source),
      })
      const parent = Query.define("parent", {
        success: Schema.Number,
        staleTime: "1 hour",
        fetch: () => Effect.orDie(child.get({})),
      })
      const top = Query.define("top", {
        success: Schema.Number,
        staleTime: "1 hour",
        fetch: () => Effect.orDie(parent.get({})),
      })
      const p = yield* parent.keyOfEffect({})
      const t = yield* top.keyOfEffect({})
      expect(yield* top.get({})).toBe(1)
      yield* store.set(Store.key(yield* child.keyOfEffect({}), Schema.Number), 2)
      expect(store.peek(p)).toEqual(Option.none())
      expect(store.peek(t)).toEqual(Option.none())
      expect(yield* top.get({})).toBe(2)
      source = 3
      yield* store.expire([pricesTag])
      expect(store.peek(p)).toEqual(Option.none())
      expect(store.peek(t)).toEqual(Option.none())
      expect(yield* top.get({})).toBe(3)
    }),
  ))

it.each([
  { scenario: "without a change", invalidate: false, attempts: 1, expected: "1,2" },
  { scenario: "across an invalidation", invalidate: true, attempts: 2, expected: "3,4" },
])("reads a no-store child twice $scenario", ({ invalidate, attempts, expected }) =>
  run(
    Effect.gen(function* () {
      const store = yield* Store.Store
      const entered = yield* Deferred.make<void>()
      const released = yield* Deferred.make<void>()
      const counts = { child: 0, parent: 0 }
      const child = Query.define("private", {
        success: Schema.Number,
        fetch: (_, { respond }) =>
          Effect.sync(() => {
            respond(new Headers({ "cache-control": "no-store" }))
            return ++counts.child
          }),
      })
      const parent = Query.define("pair", {
        success: Schema.String,
        staleTime: "1 hour",
        fetch: () =>
          Effect.gen(function* () {
            counts.parent++
            const first = yield* Effect.orDie(child.get({}))
            yield* Deferred.succeed(entered, undefined)
            yield* Deferred.await(released)
            const second = yield* Effect.orDie(child.get({}))
            return `${first},${second}`
          }),
      })
      const result = yield* Effect.forkChild(parent.get({}))
      yield* Deferred.await(entered)
      yield* Effect.when(child.invalidate({}), Effect.succeed(invalidate))
      yield* Deferred.succeed(released, undefined)
      const data = yield* Fiber.join(result)
      expect(counts).toEqual({ child: 2 * attempts, parent: attempts })
      expect(data).toBe(expected)
      expect(store.peek(yield* child.keyOfEffect({}))).toEqual(Option.none())
      expect(store.peek(yield* parent.keyOfEffect({}))).toEqual(Option.none())
    }),
  ),
)

it("checks child revisions before handing over a no-store answer", () =>
  run(
    Effect.gen(function* () {
      const store = yield* Store.Store
      const child = part("child", 1)
      const entered = yield* Deferred.make<void>()
      const released = yield* Deferred.make<void>()
      let count = 0
      const parent = Query.define("secret", {
        success: Schema.Number,
        fetch: (_, { respond }) =>
          Effect.gen(function* () {
            respond(new Headers({ "cache-control": "no-store" }))
            const data = yield* Effect.orDie(child.get({}))
            if (++count === 1) {
              yield* Deferred.succeed(entered, undefined)
              yield* Deferred.await(released)
            }
            return data
          }),
      })
      const result = yield* Effect.forkChild(parent.get({}))
      yield* Deferred.await(entered)
      yield* store.set(Store.key(yield* child.keyOfEffect({}), Schema.Number), 2)
      yield* Deferred.succeed(released, undefined)
      expect(yield* Fiber.join(result)).toBe(2)
      expect(count).toBe(2)
      expect(store.peek(yield* parent.keyOfEffect({}))).toEqual(Option.none())
    }),
  ))

it("rejects a cold grandparent after a child tag was expired before loading either ancestor", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const warm = yield* Caches.make
      const pricingTag = Query.tag("pricing")
      const child = Query.define("child", {
        success: Schema.Number,
        staleTime: "1 hour",
        tags: () => [pricingTag],
        fetch: () => Effect.succeed(1),
      })
      const parent = Query.define("parent", {
        success: Schema.Number,
        staleTime: "1 hour",
        fetch: () => Effect.orDie(child.get({})),
      })
      const top = Query.define("top", {
        success: Schema.Number,
        staleTime: "1 hour",
        fetch: () => Effect.orDie(parent.get({})),
      })
      expect(yield* top.get({}).pipe(Store.provide(warm))).toBe(1)
      const cold = yield* Caches.make
      yield* cold.expire([pricingTag])
      const key = yield* top.keyOfEffect({})
      expect(
        yield* cold.read(key, { force: false, staleMillis: 60_000, schema: Schema.Number, load: Effect.succeed(9) }),
      ).toMatchObject({ source: "network", data: 9 })
    }).pipe(Effect.scoped, Effect.provide(Persistence.layerKvs), Effect.provide(KeyValueStore.layerMemory)),
  ))

it("never restores a projection from disk when its private inputs have no exact revisions", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const warm = yield* Caches.make
      const family = "concealed"
      const child = part(family, 1)
      const key = yield* part("projection", 9).keyOfEffect({})
      const options = { force: false, staleMillis: 60_000, schema: Schema.Number, load: Effect.succeed(9) }
      yield* warm.adopt(key, 1, {
        schema: Schema.Number,
        lifetime: { freshFor: 60_000, usableFor: null },
        builtFrom: [tagOf(family)],
      })
      expect(yield* warm.read(key, options)).toMatchObject({ source: "cache", data: 1 })
      const cold = yield* Caches.make
      yield* cold.expire([yield* child.keyOfEffect({})])
      expect(yield* cold.read(key, options)).toMatchObject({ source: "network", data: 9 })
    }).pipe(Effect.scoped, Effect.provide(Persistence.layerKvs), Effect.provide(KeyValueStore.layerMemory)),
  ))

it("keeps in-memory dependency revisions when persistent storage refuses writes", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const kvs = yield* KeyValueStore.KeyValueStore
      const refused = new KeyValueStore.KeyValueStoreError({ method: "set", message: "quota" })
      const store = yield* Caches.make.pipe(
        Effect.provideService(
          KeyValueStore.KeyValueStore,
          KeyValueStore.KeyValueStore.of({
            ...kvs,
            set: (key, value) => (key.includes(":version:") ? Effect.fail(refused) : kvs.set(key, value)),
          }),
        ),
      )
      const child = part("child", 1)
      let calls = 0
      const parent = Query.define("parent", {
        success: Schema.Number,
        staleTime: "1 hour",
        fetch: () =>
          Effect.gen(function* () {
            calls++
            return yield* Effect.orDie(child.get({}))
          }),
      })
      expect(yield* parent.get({}).pipe(Store.provide(store))).toBe(1)
      expect(calls).toBe(1)
      yield* store.set(Store.key(yield* child.keyOfEffect({}), Schema.Number), 2)
      expect(yield* parent.get({}).pipe(Store.provide(store))).toBe(2)
      expect(calls).toBe(2)
    }).pipe(Effect.scoped, Effect.provide(Persistence.layerKvs), Effect.provide(KeyValueStore.layerMemory)),
  ))

it("follows only the declared query family of a private shipped value while a screen owns it", () =>
  run(
    Effect.gen(function* () {
      const store = yield* Store.Store
      const page = "private summary"
      let visible = true
      yield* store.retainWhile((key) => visible && key === page)
      const own = Query.define("item:detail", {
        args: { slug: Schema.String },
        success: Schema.Number,
        fetch: () => Effect.succeed(1),
      })
      const other = Query.define("item:detail:more", {
        args: { slug: Schema.String },
        success: Schema.Number,
        fetch: () => Effect.succeed(1),
      })
      const a = Store.key(yield* own.keyOfEffect({ slug: "x:y" }), Schema.Number)
      const b = Store.key(yield* other.keyOfEffect({ slug: "x:y" }), Schema.Number)
      const events = yield* store.expirations
      const hydrate = Effect.gen(function* () {
        expect(yield* store.revoke(page, yield* store.version(page), { queries: ["item:detail"] })).toBe(true)
      })
      yield* hydrate
      yield* store.set(b, 3)
      expect(yield* expiredKeys(events)).not.toContain(page)
      yield* store.set(a, 4)
      expect(yield* expiredKeys(events)).toContain(page)
      yield* hydrate
      yield* store.expire([tagOf("item:detail")])
      expect(yield* expiredKeys(events)).toContain(page)
      yield* hydrate
      visible = false
      yield* store.set(a, 5)
      expect(yield* expiredKeys(events)).not.toContain(page)
      visible = true
      yield* store.set(Store.key(page, Schema.Number), 9)
      yield* store.set(a, 6)
      expect(yield* expiredKeys(events)).not.toContain(page)
    }),
  ))

it("an interrupted refresh leaves the previous value and its subscriptions intact", () =>
  run(
    Effect.gen(function* () {
      const store = yield* Store.Store
      const child = part("child", 1)
      const parent = Query.define("parent", {
        success: Schema.Number,
        staleTime: "1 hour",
        fetch: () => Effect.orDie(child.get({})),
      })
      const p = yield* parent.keyOfEffect({})
      const c = yield* child.keyOfEffect({})
      expect(yield* parent.get({})).toBe(1)
      const entered = yield* Deferred.make<void>()
      const refresh = yield* Effect.forkChild(
        read(parent.definition, {}, () => Effect.andThen(Deferred.succeed(entered, undefined), Effect.never), {
          force: true,
        }),
      )
      yield* Deferred.await(entered)
      yield* store.interruptLoads
      expect(Exit.isFailure(yield* Fiber.await(refresh))).toBe(true)
      expect(yield* dependenciesOf(store, p)).toEqual([c])
      yield* store.set(Store.key(c, Schema.Number), 2)
      expect(yield* parent.get({})).toBe(2)
    }),
  ))
