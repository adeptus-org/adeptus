import { Deferred, Effect, Fiber, Layer, Option, Schema, Scope } from "effect"
import { KeyValueStore, Persistence } from "effect/persistence"
import { expect, it } from "@effect/vitest"
import { Query, Route, Router } from "../../src"
import { Store, Freshness } from "../../src/advanced"
import * as Navigation from "../../src/navigation"
import * as Caches from "../../src/cache"
import { eventually } from "../support/eventually"
import { headless } from "../support/headless"

const persisted = <A>(
  task: Effect.Effect<A, unknown, Scope.Scope | KeyValueStore.KeyValueStore | Persistence.Persistence>,
) => task.pipe(Effect.provide(Persistence.layerKvs), Effect.provide(KeyValueStore.layerMemory))
const readOptions = { force: false, staleMillis: 60_000 }
const key = Store.key("shared", Schema.String)

it.effect("coalesces two overlapping forced revalidations of the same key", () =>
  persisted(
    Effect.gen(function* () {
      const cache = yield* Caches.make
      const started = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const joined = yield* Deferred.make<void>()
      let loads = 0
      const load = Effect.gen(function* () {
        loads++
        yield* Deferred.succeed(started, undefined)
        yield* Deferred.await(release)
        return loads
      })
      const revalidate = cache.read(key.name, {
        ...readOptions,
        force: true,
        load,
        onJoin: () => Effect.asVoid(Deferred.succeed(joined, undefined)),
      })
      const first = yield* Effect.forkChild(revalidate)
      yield* Deferred.await(started)
      const second = yield* Effect.forkChild(revalidate)
      yield* Deferred.await(joined)
      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(first)
      yield* Fiber.join(second)
      expect(loads).toBe(1)
    }),
  ),
)

it.effect("a late network result cannot overwrite a later explicit write", () =>
  persisted(
    Effect.gen(function* () {
      const cache = yield* Caches.make
      const started = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const request = yield* Effect.forkChild(
        cache.read(key.name, {
          ...readOptions,
          schema: Schema.String,
          force: true,
          load: Effect.gen(function* () {
            yield* Deferred.succeed(started, undefined)
            yield* Deferred.await(release)
            return "before edit"
          }),
        }),
      )
      yield* Deferred.await(started)
      yield* cache.set(key, "after edit")
      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(request)
      expect(Option.getOrNull(cache.peek(key.name))?.data).toBe("after edit")
    }),
  ),
)

it.effect("a no-store response opted into route.persist is absent from the browser entry", () =>
  persisted(
    Effect.provide(
      Effect.gen(function* () {
        const secret = "private response"
        class Account extends Query.Service<Account>()("review/Account", { success: Schema.String }) {
          static readonly layer = this.toLayer((_, { respond }) =>
            Effect.sync(() => {
              respond(new Headers({ "cache-control": "no-store" }))
              return secret
            }),
          )
        }
        const route = Route.define({ id: "account", persist: true, query: () => Route.query(Account, {}) })
        const home = Route.define({ id: "home", load: () => Effect.succeed("home") })
        const memory = yield* Navigation.makeMemory("https://app.test/")
        const cache = yield* Caches.make
        const router = yield* Router.make({
          routes: Route.tree([
            { path: "/", route: home },
            { path: "/account", route: route },
          ]),
        }).pipe(
          Effect.provideService(Navigation.Navigation, memory.backend),
          Store.provide(cache),
          Effect.provide(yield* Layer.build(Account.layer)),
        )
        yield* router.navigate("/account")
        yield* Effect.yieldNow
        // `?? null`: once fixed, the entry may hold no state at all.
        expect(JSON.stringify(memory.state() ?? null)).not.toContain(secret)
      }),
      headless,
    ),
  ),
)

it.live("an expired must-revalidate value cannot be returned as stored in a fresh document", () =>
  persisted(
    Effect.gen(function* () {
      const first = yield* Caches.make
      const second = yield* Caches.make // independent in-memory caches over the same durable KeyValueStore
      const headers = new Headers({ "cache-control": "max-age=0, must-revalidate" })
      yield* first.read(key.name, {
        ...readOptions,
        schema: Schema.String,
        load: Effect.succeed("old"),
        freshness: () => Freshness.fromHeaders(headers),
      })
      yield* Effect.sleep("5 millis")
      const result = yield* second.read(key.name, {
        ...readOptions,
        schema: Schema.String,
        load: Effect.succeed("new"),
        freshness: () => Freshness.fromHeaders(headers),
      })
      // toMatchObject: a read also says whether its value may be kept (no-store), since the fixes.
      expect(result).toMatchObject({ source: "network", data: "new" })
    }),
  ),
)

// no-cache is drawn while it is validated, whatever stale-while-revalidate says; a query
// that must not be seen old waits (whenStale: "wait").
it("no-cache is drawn while it is validated, whatever stale-while-revalidate says", () => {
  const headers = new Headers({ "cache-control": "no-cache, stale-while-revalidate=60" })
  expect(Option.map(Freshness.fromHeaders(headers), (said) => said.staleFor)).toEqual(
    Option.some(Number.POSITIVE_INFINITY),
  )
})

it.effect("a previously cacheable value is not resurrected after its forced refresh says no-store", () =>
  persisted(
    Effect.gen(function* () {
      const cache = yield* Caches.make
      yield* cache.read(key.name, { ...readOptions, load: Effect.succeed("previous account") })
      const noStore = new Headers({ "cache-control": "no-store" })
      yield* cache.read(key.name, {
        ...readOptions,
        force: true,
        load: Effect.succeed("current account"),
        freshness: () => Freshness.fromHeaders(noStore),
      })
      const next = yield* cache.read(key.name, { ...readOptions, load: Effect.succeed("check again") })
      expect(next.data).toBe("check again")
    }),
  ),
)

it.effect("overlapping version writes in two independent tabs cannot accept the same old snapshot", () =>
  persisted(
    Effect.gen(function* () {
      const kv = yield* KeyValueStore.KeyValueStore
      const bothRead = yield* Deferred.make<void>()
      let reads = 0
      // Deterministically schedule two tabs obtaining the same old value before either set.
      // Only intercept the vulnerable read; all the backing store writes remain real.
      const shared = {
        ...kv,
        get: (name: string) =>
          Effect.gen(function* () {
            const captured = yield* kv.get(name)
            if (name === "adeptus-v2:0::version:shared" && reads < 2) {
              reads++
              if (reads === 2) yield* Deferred.succeed(bothRead, undefined)
              yield* Deferred.await(bothRead)
            }
            return captured
          }),
      }
      const tab = Caches.make.pipe(Effect.provideService(KeyValueStore.KeyValueStore, shared))
      const a = yield* tab,
        b = yield* tab
      yield* Effect.all([a.set(key, "A"), b.set(key, "B")], { concurrency: "unbounded" })
      // Adapted to the fix: a version is a token per write, not a counter. Both tabs read the
      // same old version, and their writes still get different tokens: a snapshot taken with
      // the one overwritten is no longer current.
      const final = yield* a.version(key.name)
      expect(final).not.toBe("")
      expect(yield* b.version(key.name)).not.toBe("1")
      expect(yield* b.version(key.name)).toBe(final)
    }),
  ),
)

it.live("on a cold reload, a resource found only in durable storage is also revalidated", () =>
  persisted(
    Effect.provide(
      Effect.gen(function* () {
        const previousTab = yield* Caches.make
        let mainRequests = 0,
          resourceRequests = 0
        class Feed extends Query.Service<Feed>()("review/Feed", { success: Schema.String, staleTime: "1 minute" }) {
          static readonly layer = this.toLayer(() =>
            Effect.sync(() => {
              mainRequests++
              return "new main"
            }),
          )
        }
        class Detail extends Query.Service<Detail>()("review/FeedDetail", {
          success: Schema.String,
          staleTime: "1 minute",
        }) {
          static readonly layer = this.toLayer(() =>
            Effect.sync(() => {
              resourceRequests++
              return "new resource"
            }),
          )
        }
        yield* previousTab.read(Feed.keyOf({})!, {
          ...readOptions,
          load: Effect.succeed("old main"),
          schema: Schema.String,
        })
        yield* previousTab.read(Detail.keyOf({})!, {
          ...readOptions,
          load: Effect.succeed("old resource"),
          schema: Schema.String,
        })
        const page = Route.define({
          id: "feed",
          persist: true,
          query: () => Route.query(Feed, {}),
          resources: () => ({ detail: Route.query(Detail, {}) }),
        })
        const memory = yield* Navigation.makeMemory("https://app.test/feed", { activation: "reload" })
        const cache = yield* Caches.make
        const router = yield* Router.make({ routes: Route.tree([{ path: "/feed", route: page }]) }).pipe(
          Effect.provideService(Navigation.Navigation, memory.backend),
          Store.provide(cache),
          Effect.provide(yield* Layer.build(Layer.mergeAll(Feed.layer, Detail.layer))),
        )
        // Both answers arrived, and a request too many had the time to show.
        yield* eventually(() => {
          const { screen } = router.snapshot()
          return screen._tag === "Ready" && screen.resources.detail?._tag === "Ready"
        })
        yield* Effect.sleep("20 millis")
        const screen = router.snapshot().screen
        expect(mainRequests).toBe(1)
        expect({ resourceRequests, resource: screen._tag === "Ready" && screen.resources.detail }).toEqual({
          resourceRequests: 1,
          resource: { _tag: "Ready", value: "new resource" },
        })
      }),
      headless,
    ),
  ),
)

it.live.each([
  ["HTTP window exhausted", "max-age=0", "exhausted"],
  ["key explicitly expired", "max-age=3600", "expire"],
  ["HTTP SWR", "max-age=0, stale-while-revalidate=60", "swr"],
  ["key marked stale", "max-age=3600", "invalidate"],
])("%s: refreshing known data asks the fetch to revalidate", ([, cacheControl, step]) =>
  persisted(
    Effect.provide(
      Effect.gen(function* () {
        const secondRead = yield* Deferred.make<void>()
        const modes: Array<RequestCache | undefined> = []
        const route = Route.define({
          id: "docs",
          load: {
            key: () => "doc",
            freshness: "http",
            run: ({ cache, respond }) =>
              Effect.gen(function* () {
                modes.push(cache)
                respond?.(new Headers({ "cache-control": cacheControl }))
                if (modes.length === 2) yield* Deferred.succeed(secondRead, undefined)
                return modes.length
              }),
          },
        })
        const home = Route.define({ id: "home", load: () => Effect.succeed("home") })
        const memory = yield* Navigation.makeMemory("https://app.test/")
        const cache = yield* Caches.make
        const router = yield* Router.make({
          routes: Route.tree([
            { path: "/", route: home },
            { path: "/docs", route: route },
          ]),
        }).pipe(Effect.provideService(Navigation.Navigation, memory.backend), Store.provide(cache))
        yield* router.navigate("/docs")
        yield* router.navigate("/")
        yield* Effect.sleep("5 millis")
        if (step === "expire") yield* cache.expire(["doc"])
        if (step === "invalidate") yield* cache.invalidate("doc")
        yield* router.navigate("/docs")
        yield* Deferred.await(secondRead)
        expect(modes).toEqual(["default", "no-cache"])
      }),
      headless,
    ),
  ),
)
