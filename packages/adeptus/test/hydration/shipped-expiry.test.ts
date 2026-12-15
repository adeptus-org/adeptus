import { Clock, Cause, Deferred, Effect, Layer, Queue, Schema, SchemaGetter, Stream } from "effect"
import { TestClock } from "effect/testing"
import { expect, it } from "vitest"
import { Query, Route, Router } from "../../src"
import { testCache } from "../support/defaults"
import { Store } from "../../src/advanced"
import * as Cache from "../../src/cache"
import type { CacheShape } from "../../src/core/cache/CachePort"
import * as Navigation from "../../src/navigation"
import type { LateEntry } from "../../src/internal"
import { headless } from "../support/headless"

it("invalidating a key while decoding its reserved response drops that response", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const source = { value: 1 }
      const fetched = yield* Deferred.make<void>()
      const entered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const codec = Schema.Number.pipe(
        Schema.decodeTo(Schema.Number, {
          decode: SchemaGetter.transformEffect((n) => {
            if (n !== 1) return Effect.succeed(n)
            return Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release)), Effect.as(n))
          }),
          encode: SchemaGetter.transform((n) => n),
        }),
      )
      const count = Query.define("qa/count", {
        success: codec,
        fetch: () => Deferred.succeed(fetched, undefined).pipe(Effect.as(source.value)),
      })
      const key = yield* count.keyOfEffect({})
      const page = Route.define({
        id: "page",
        load: () => Effect.succeed("p"),
        resources: () => ({ count: Route.query(count, {}) }),
        actions: ({ action }) => ({
          save: action({
            run: () =>
              Effect.sync(() => {
                source.value = 2
              }),
            invalidates: () => [Route.query(count, {})],
          }),
        }),
      })
      const queue = yield* Queue.unbounded<LateEntry, Cause.Done>()
      const render = "r",
        identity = "",
        query = count.definition.name
      const router = yield* Router.make({
        routes: Route.tree([{ path: "/", route: page }]),
        hydrate: { identity, render, entries: [], pending: [{ key, query }], late: Stream.fromQueue(queue) },
      })
      yield* router.firstScreen
      yield* Queue.offer(queue, {
        identity,
        render,
        entry: {
          key,
          query,
          result: { _tag: "Success", value: 1 },
          lifetime: { freshFor: 2000, usableFor: null },
        },
      })
      yield* Deferred.await(entered)
      yield* router.act(page, "save", "/")
      yield* Deferred.await(fetched)
      yield* Deferred.succeed(release, undefined)
      yield* Effect.promise(() =>
        expect
          .poll(() => router.snapshot().screen, { timeout: 1000 })
          .toMatchObject({ resources: { count: { _tag: "Ready", value: 2 } } }),
      )
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.mergeAll(testCache, headless, Navigation.layerMemory("https://app.test/"))),
    ),
  ))

it("the hydrated page answers its tag on the first screen", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const source = { value: 1 }
      const familyTag = Query.tag("family")
      const count = Query.define("qa/count", {
        success: Schema.Number,
        tags: () => [familyTag],
        fetch: () => Effect.succeed(source.value),
      })
      const key = yield* count.keyOfEffect({})
      const page = Route.define({
        id: "page",
        query: () => Route.query(count, {}),
        actions: ({ action }) => ({
          save: action({
            run: () =>
              Effect.sync(() => {
                source.value = 2
              }),
            invalidates: () => [familyTag],
          }),
        }),
      })
      const router = yield* Router.make({
        routes: Route.tree([{ path: "/", route: page }]),
        hydrate: {
          identity: "",
          entries: [],
          initialData: [
            {
              key,
              query: count.definition.name,
              value: 1,
              storable: true,
              lifetime: { freshFor: 60_000, usableFor: null },
            },
          ],
        },
      })
      yield* router.firstScreen
      yield* router.act(page, "save", "/")
      yield* Effect.promise(() =>
        expect.poll(() => router.snapshot().screen, { timeout: 700 }).toMatchObject({ data: 2 }),
      )
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.mergeAll(testCache, headless, Navigation.layerMemory("https://app.test/"))),
    ),
  ))

it("revalidates a shipped resource whose reuse window ended before hydration", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const calls = { count: 0 }
      const head = Query.define("sheet", { success: Schema.Number, fetch: () => Effect.succeed(1) })
      const detail = Query.define("quantity", {
        success: Schema.Number,
        fetch: () =>
          Effect.sync(() => {
            calls.count++
            return 2
          }),
      })
      const page = Route.define({
        id: "page",
        query: () => Route.query(head, {}),
        resources: () => ({ detail: Route.query(detail, {}) }),
      })
      const router = yield* Router.make({
        routes: Route.tree([{ path: "/", route: page }]),
        hydrate: {
          render: "r",
          identity: "",
          receivedAt: (yield* Clock.currentTimeMillis) - 2500,
          initialData: [{ key: yield* head.keyOfEffect({}), query: "sheet", value: 1 }],
          entries: [
            {
              key: yield* detail.keyOfEffect({}),
              query: "quantity",
              result: { _tag: "Success", value: 1 },
              lifetime: { freshFor: 1000, usableFor: 1000 },
            },
          ],
        },
      })
      yield* router.firstScreen
      yield* Effect.promise(() =>
        expect
          .poll(() => router.snapshot().screen, { timeout: 500 })
          .toMatchObject({ resources: { detail: { _tag: "Ready", value: 2 } } }),
      )
      expect(calls.count).toBe(1)
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.mergeAll(testCache, headless, Navigation.layerMemory("https://app.test/"))),
    ),
  ))

it.each([
  { hook: "claim", age: 0, usableFor: 1000, shown: 2, adoptions: 0 },
  { hook: "adopt", age: 0, usableFor: 1000, shown: 2, adoptions: 1 },
  { hook: "none", age: 2000, usableFor: 1000, shown: 2, adoptions: 0 },
  { hook: "adopt", age: 2000, usableFor: null, shown: 1, adoptions: 1 },
])(
  "honors a late resource's usableFor=$usableFor across $hook, received $age ms ago",
  ({ hook, age, usableFor, shown, adoptions }) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const calls = { adopt: 0, waiting: false }
        const slow = (method: string) =>
          Effect.suspend(() => {
            if (calls.waiting && method === hook) return TestClock.adjust(1500)
            return Effect.void
          })
        const adapter = Layer.effect(
          Cache.Cache,
          Effect.map(Cache.Cache, (base): CacheShape => ({
            ...base,
            claim: (...args) => Effect.andThen(slow("claim"), base.claim(...args)),
            adopt: (...args) =>
              Effect.andThen(
                Effect.sync(() => {
                  calls.adopt++
                }),
                Effect.andThen(slow("adopt"), base.adopt(...args)),
              ),
          })),
        ).pipe(Layer.provide(Cache.none))
        const ports = yield* Layer.build(Store.ports(adapter))
        const item = Query.define("delivery/quantity", { success: Schema.Number, fetch: () => Effect.succeed(2) })
        const key = yield* item.keyOfEffect({})
        const query = item.definition.name
        const page = Route.define({
          id: "page",
          load: () => Effect.succeed(0),
          resources: () => ({ quantity: Route.query(item, {}) }),
        })
        const queue = yield* Queue.unbounded<LateEntry & { readonly receivedAt: number }, Cause.Done>()
        const router = yield* Router.make({
          routes: Route.tree([{ path: "/", route: page }]),
          hydrate: {
            identity: "",
            render: "r",
            entries: [],
            pending: [{ key, query }],
            late: Stream.fromQueue(queue),
          },
        }).pipe(Effect.provide(ports))
        yield* router.firstScreen
        calls.waiting = true
        const receivedAt = (yield* Clock.currentTimeMillis) - age
        yield* Queue.offer(queue, {
          render: "r",
          identity: "",
          receivedAt,
          entry: {
            key,
            query,
            result: { _tag: "Success", value: 1 },
            lifetime: { freshFor: 0, usableFor },
          },
        })
        yield* Stream.runHead(
          Stream.filter(
            router.changes,
            ({ screen }) => screen._tag === "Ready" && screen.resources.quantity?._tag === "Ready",
          ),
        )
        expect(router.snapshot().screen).toMatchObject({ resources: { quantity: { value: shown } } })
        expect(calls.adopt).toBe(adoptions)
      }).pipe(
        Effect.scoped,
        Effect.provide(Layer.mergeAll(headless, Navigation.layerMemory("https://app.test/"), TestClock.layer())),
      ),
    ),
)
