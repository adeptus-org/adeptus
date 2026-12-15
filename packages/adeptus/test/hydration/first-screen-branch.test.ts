// The router is handed over at once unless its whole first screen can be drawn without
// the network: a page at hand under a layout that is not waits for nobody.
import { Deferred, Effect, Fiber, Layer, Option, Schema } from "effect"
import { KeyValueStore, Persistence } from "effect/persistence"
import { TestClock } from "effect/testing"
import { describe, expect, it } from "vitest"
import { Query, Route, Router } from "../../src"
import { Store } from "../../src/advanced"
import * as Navigation from "../../src/navigation"
import * as Caches from "../../src/cache"
import { layerMemory, testCache } from "../support/defaults"
import { headless } from "../support/headless"

describe("a first screen whose page is at hand and whose layout is not", () => {
  it("does not keep the router from being handed over", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* Effect.forkScoped(Effect.forever(Effect.andThen(TestClock.adjust("1 millis"), Effect.yieldNow)))
          const never = yield* Deferred.make<string>()
          const pageQ = Query.define("test/first-branch/page", {
            args: {},
            success: Schema.String,
            fetch: () => Effect.succeed("page"),
          })
          const shell = Route.define({ id: "shell", load: () => Deferred.await(never) })
          const page = Route.define({ id: "page", query: () => Route.query(pageQ, {}) })
          const store = yield* Caches.make
          // The page's entry is in the store already, as a server's render would have put it.
          yield* store.set(Store.key(pageQ.keyOf({})!, Schema.String), "page")
          const memory = yield* Navigation.makeMemory("https://app.test/s/p")
          const making = yield* Effect.forkChild(
            Router.make({
              routes: Route.tree([{ path: "/s", layout: shell, children: [{ path: "p", route: page }] }]),
            }).pipe(Effect.provideService(Navigation.Navigation, memory.backend), Store.provide(store)),
          )
          yield* Effect.sleep("20 millis")
          expect(making.pollUnsafe()?._tag).toBe("Success")
          yield* Fiber.interrupt(making)
        }),
      ).pipe(
        Effect.provide(
          Layer.mergeAll(
            headless,
            Persistence.layerKvs.pipe(Layer.provideMerge(KeyValueStore.layerMemory)),
            TestClock.layer(),
          ),
        ),
      ),
    ))
})

const services = Layer.mergeAll(
  headless,
  Persistence.layerKvs.pipe(Layer.provideMerge(KeyValueStore.layerMemory)),
  TestClock.layer(),
)

describe("a first screen already warm in the store it shares", () => {
  it("is drawn Ready at once, with no read of the network, the ordinary loader's memory too", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* Effect.forkScoped(Effect.forever(Effect.andThen(TestClock.adjust("1 millis"), Effect.yieldNow)))
          const reads: Array<string> = []
          const pageQ = Query.define("test/first-branch/warm-page", {
            args: {},
            success: Schema.String,
            staleTime: "1 minute",
            fetch: () => Effect.sync(() => (reads.push("page"), "page")),
          })
          const shell = Route.define({
            id: "shell",
            staleTime: "1 minute",
            load: () => Effect.sync(() => (reads.push("shell"), "shell")),
          })
          const page = Route.define({ id: "page", query: () => Route.query(pageQ, {}) })
          const tree = Route.tree([{ path: "/s", layout: shell, children: [{ path: "p", route: page }] }])
          const store = yield* Caches.make
          const open = Effect.gen(function* () {
            const memory = yield* Navigation.makeMemory("https://app.test/s/p")
            return yield* Router.make({ routes: tree }).pipe(
              Effect.provideService(Navigation.Navigation, memory.backend),
              Store.provide(store),
            )
          })
          const first = yield* open
          yield* first.firstScreen
          expect(reads).toEqual(["shell", "page"])
          const second = yield* open
          expect(second.snapshot().screen).toMatchObject({ _tag: "Ready", data: "page" })
          expect(reads).toEqual(["shell", "page"])
        }),
      ).pipe(Effect.provide(services)),
    ))
})

describe("a document reloaded, whose page does not persist", () => {
  it("draws the fresh answer the server's render shipped without asking for it again", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* Effect.forkScoped(Effect.forever(Effect.andThen(TestClock.adjust("1 millis"), Effect.yieldNow)))
          const never = yield* Deferred.make<string>()
          const reads: string[] = []
          const pageQ = Query.define("test/first-branch/shipped-page", {
            args: {},
            success: Schema.String,
            fetch: () =>
              Effect.andThen(
                Effect.sync(() => reads.push("page")),
                Deferred.await(never),
              ),
          })
          const page = Route.define({ id: "page", query: () => Route.query(pageQ, {}) })
          const memory = yield* Navigation.makeMemory("https://app.test/p", { activation: "reload" })
          const making = yield* Effect.forkChild(
            Router.make({
              routes: Route.tree([{ path: "/p", route: page }]),
              hydrate: {
                identity: "",
                entries: [
                  {
                    key: pageQ.keyOf({})!,
                    query: "test/first-branch/shipped-page",
                    lifetime: { freshFor: 60_000, usableFor: null },
                    result: { _tag: "Success", value: "shipped" },
                  },
                ],
              },
            }).pipe(Effect.provideService(Navigation.Navigation, memory.backend)),
          )
          yield* Effect.sleep("20 millis")
          const router = Option.getOrThrow(
            Option.fromUndefinedOr(making.pollUnsafe()?._tag === "Success" ? yield* Fiber.join(making) : undefined),
          )
          expect(router.snapshot().screen).toMatchObject({ _tag: "Ready", data: "shipped" })
          expect(reads).toEqual([])
          yield* router.reload
          yield* Effect.sleep("20 millis")
          expect(reads).toEqual(["page"])
        }),
      ).pipe(Effect.provide(Layer.merge(services, layerMemory))),
    ))
})

describe("a reload with a mix of server-rendered and locally cached data", () => {
  it.each(["page", "layout"] as const)("revalidates the local level when the render supplied the %s", (shipped) =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const reads: string[] = []
          const query = (level: string) =>
            Query.define("test/first-branch/" + level, {
              args: {},
              success: Schema.String,
              staleTime: "1 minute",
              fetch: () =>
                Effect.sync(() => {
                  reads.push(level)
                  return "network " + level
                }),
            })
          const pageQuery = query("page")
          const layoutQuery = query("layout")
          const page = Route.define({ id: "page", persist: true, query: () => Route.query(pageQuery, {}) })
          const layout = Route.define({ id: "layout", query: () => Route.query(layoutQuery, {}) })
          const local = shipped === "page" ? "layout" : "page"
          const localQuery = local === "layout" ? layoutQuery : pageQuery
          const shippedQuery = shipped === "page" ? pageQuery : layoutQuery
          const store = yield* Store.Store
          yield* store.set(Store.key(localQuery.keyOf({})!, Schema.String), "old " + local)
          const memory = yield* Navigation.makeMemory("https://app.test/s/p", { activation: "reload" })
          const router = yield* Router.make({
            routes: Route.tree([{ path: "/s", layout, children: [{ path: "p", route: page }] }]),
            hydrate: {
              identity: "",
              entries: [
                {
                  key: shippedQuery.keyOf({})!,
                  query: shippedQuery.definition.name,
                  lifetime: { freshFor: 60_000, usableFor: null },
                  result: { _tag: "Success", value: "SSR " + shipped },
                },
              ],
            },
          }).pipe(Effect.provideService(Navigation.Navigation, memory.backend))
          yield* router.firstScreen
          yield* TestClock.adjust("1 millis")
          expect(reads).toEqual([local])
          expect(router.snapshot().screen).toMatchObject({
            _tag: "Ready",
            data: shipped === "page" ? "SSR page" : "network page",
            layouts: [{ data: shipped === "layout" ? "SSR layout" : "network layout" }],
          })
        }),
      ).pipe(Effect.provide(Layer.merge(services, layerMemory))),
    ),
  )

  it("revalidates a local write that replaced the accepted render before the page opened", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const store = yield* Store.Store
          const fetched = yield* Deferred.make<void>()
          const query = Query.define("test/first-branch/updated", {
            args: {},
            success: Schema.String,
            staleTime: "1 minute",
            fetch: () => Effect.as(Deferred.succeed(fetched, undefined), "revalidated"),
          })
          const key = Store.key(query.keyOf({})!, Schema.String)
          const page = Route.define({
            id: "page",
            persist: true,
            query: () => Route.query(query, {}),
            // The value is equal; the newer store version is the local writer's.
            guard: () => Effect.asVoid(store.set(key, "SSR")),
          })
          const memory = yield* Navigation.makeMemory("https://app.test/p", { activation: "reload" })
          const router = yield* Router.make({
            routes: Route.tree([{ path: "/p", route: page }]),
            hydrate: {
              identity: "",
              entries: [
                {
                  query: query.definition.name,
                  key: key.name,
                  lifetime: { freshFor: 60_000, usableFor: null },
                  result: { _tag: "Success", value: "SSR" },
                },
              ],
            },
          }).pipe(Effect.provideService(Navigation.Navigation, memory.backend))
          yield* TestClock.adjust("1 millis")
          expect(yield* Deferred.isDone(fetched)).toBe(true)
          expect(router.snapshot().screen).toMatchObject({ _tag: "Ready", data: "revalidated" })
        }),
      ).pipe(Effect.provide(Layer.merge(services, layerMemory))),
    ))

  it.each([
    { reason: "expired", usableFor: 0, value: "expired SSR" },
    { reason: "invalid", usableFor: 60_000, value: 123 },
  ])("fetches the page once when the render supplied an $reason answer", ({ usableFor, value }) =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          let fetches = 0
          const query = Query.define("test/first-branch/fallback", {
            args: {},
            success: Schema.String,
            fetch: () => Effect.sync(() => `network ${++fetches}`),
          })
          const page = Route.define({ id: "page", query: () => Route.query(query, {}) })
          const memory = yield* Navigation.makeMemory("https://app.test/p", { activation: "reload" })
          const router = yield* Router.make({
            routes: Route.tree([{ path: "/p", route: page }]),
            hydrate: {
              identity: "",
              entries: [
                {
                  query: query.definition.name,
                  key: query.keyOf({})!,
                  lifetime: { freshFor: 0, usableFor },
                  result: { _tag: "Success", value },
                },
              ],
            },
          }).pipe(Effect.provideService(Navigation.Navigation, memory.backend))
          yield* router.firstScreen
          yield* TestClock.adjust("1 millis")
          expect(router.snapshot().screen).toMatchObject({ _tag: "Ready", data: "network 1" })
          expect(fetches).toBe(1)
        }),
      ).pipe(Effect.provide(Layer.merge(services, Store.layer.pipe(Layer.provideMerge(testCache))))),
    ),
  )
})
