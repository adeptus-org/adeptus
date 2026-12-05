import { Deferred, Effect, Fiber, Schema, Scope } from "effect"
import { KeyValueStore, Persistence } from "effect/persistence"
import { expect, it } from "vitest"
import { DataCache, Freshness, NavigationBackend, Route, Router } from "../../src/router"

const run = <A>(task: Effect.Effect<A, unknown, Scope.Scope | KeyValueStore.KeyValueStore | Persistence.Persistence>) =>
  Effect.runPromise(Effect.scoped(task.pipe(Effect.provide(Persistence.layerKvs), Effect.provide(KeyValueStore.layerMemory))))
const readOptions = { force: false, staleMillis: 60_000 }
const key = DataCache.key<string>("shared")

it("coalesces two overlapping forced revalidations of the same key", () => run(Effect.gen(function* () {
  const cache = yield* DataCache.make
  const started = yield* Deferred.make<void>()
  const release = yield* Deferred.make<void>()
  let loads = 0
  const load = Effect.gen(function* () {
    loads++
    yield* Deferred.succeed(started, undefined)
    yield* Deferred.await(release)
    return loads
  })
  const revalidate = cache.read(key, { ...readOptions, force: true, load })
  const first = yield* Effect.forkChild(revalidate)
  yield* Deferred.await(started)
  const second = yield* Effect.forkChild(revalidate)
  yield* Effect.sleep("10 millis")
  yield* Deferred.succeed(release, undefined)
  yield* Fiber.join(first)
  yield* Fiber.join(second)
  expect(loads).toBe(1)
})))

it("a late network result cannot overwrite a later explicit write", () => run(Effect.gen(function* () {
  const cache = yield* DataCache.make
  const started = yield* Deferred.make<void>()
  const release = yield* Deferred.make<void>()
  const request = yield* Effect.forkChild(cache.read(key, {
    ...readOptions, force: true, load: Effect.gen(function* () {
      yield* Deferred.succeed(started, undefined)
      yield* Deferred.await(release)
      return "before edit"
    }),
  }))
  yield* Deferred.await(started)
  yield* cache.set(key, "after edit")
  yield* Deferred.succeed(release, undefined)
  yield* Fiber.join(request)
  expect(cache.peek(key, Infinity)?.data).toBe("after edit")
})))

it("a no-store response opted into route.persist is absent from the browser entry", () => run(Effect.gen(function* () {
  const secret = "private response"
  const route = Route.define("/account", { id: "account", freshness: "http", persist: { data: Schema.String },
    load: ({ respond }) => Effect.sync(() => { respond?.(new Headers({ "cache-control": "no-store" })); return secret }),
  })
  const home = Route.define("/", { id: "home", load: () => Effect.succeed("home") })
  const memory = yield* NavigationBackend.makeMemory("https://app.test/")
  const cache = yield* DataCache.make
  const router = yield* Router.make({ routes: [home, route] }).pipe(
    Effect.provideService(NavigationBackend.NavigationBackend, memory.backend), Effect.provideService(DataCache.DataCache, cache))
  yield* router.navigate("/account")
  yield* Effect.yieldNow
  // `?? null`: once fixed, the entry may hold no state at all.
  expect(JSON.stringify(memory.state() ?? null)).not.toContain(secret)
})))

it("an expired must-revalidate value cannot be returned as stored in a fresh document", () => run(Effect.gen(function* () {
  const first = yield* DataCache.make
  const second = yield* DataCache.make  // independent in-memory caches over the same durable KeyValueStore
  const headers = new Headers({ "cache-control": "max-age=0, must-revalidate" })
  yield* first.read(key, { ...readOptions, schema: Schema.String, load: Effect.succeed("old"), freshness: () => Freshness.fromHeaders(headers) })
  yield* Effect.sleep("5 millis")
  const result = yield* second.read(key, { ...readOptions, schema: Schema.String, load: Effect.succeed("new"), freshness: () => Freshness.fromHeaders(headers) })
  // toMatchObject: a read also says whether its value may be kept (no-store), since the fixes.
  expect(result).toMatchObject({ source: "network", data: "new" })
})))

it("no-cache requires validation even when stale-while-revalidate is present", () => {
  const headers = new Headers({ "cache-control": "no-cache, stale-while-revalidate=60" })
  expect(Freshness.fromHeaders(headers)?.staleFor).toBe(0)
})

it("a previously cacheable value is not resurrected after its forced refresh says no-store", () => run(Effect.gen(function* () {
  const cache = yield* DataCache.make
  yield* cache.read(key, { ...readOptions, load: Effect.succeed("previous account") })
  const noStore = new Headers({ "cache-control": "no-store" })
  yield* cache.read(key, { ...readOptions, force: true, load: Effect.succeed("current account"), freshness: () => Freshness.fromHeaders(noStore) })
  const next = yield* cache.read(key, { ...readOptions, load: Effect.succeed("check again") })
  expect(next.data).toBe("check again")
})))

it("expiring a key invalidates its entry snapshot in a new document", () => run(Effect.gen(function* () {
  const first = yield* DataCache.make
  const second = yield* DataCache.make
  yield* first.read(key, { ...readOptions, load: Effect.succeed("old"), schema: Schema.String })
  const snapshotVersion = yield* first.version(key)
  yield* first.expire([key])
  expect(yield* second.seed(key, "old", snapshotVersion)).toBe(false)
})))

it("overlapping version writes in two independent tabs cannot accept the same old snapshot", () => run(Effect.gen(function* () {
  const kv = yield* KeyValueStore.KeyValueStore
  const bothRead = yield* Deferred.make<void>()
  let reads = 0
  // Deterministically schedule two tabs obtaining the same old value before either set.
  // Only intercept the vulnerable read; all the backing store writes remain real.
  const shared = { ...kv, get: (name: string) => Effect.gen(function* () {
    const captured = yield* kv.get(name)
    if (name === "effect-router:version:shared" && reads < 2) {
      reads++
      if (reads === 2) yield* Deferred.succeed(bothRead, undefined)
      yield* Deferred.await(bothRead)
    }
    return captured
  }) }
  const tab = DataCache.make.pipe(Effect.provideService(KeyValueStore.KeyValueStore, shared))
  const a = yield* tab, b = yield* tab
  yield* Effect.all([a.set(key, "A"), b.set(key, "B")], { concurrency: "unbounded" })
  // Adapted to the fix: a version is a token per write, not a counter. Both tabs read the
  // same old version, and their writes still get different tokens: a snapshot taken with
  // the one overwritten is no longer current.
  const final = yield* a.version(key)
  expect(final).not.toBe("")
  expect(yield* b.isCurrent(key, "1")).toBe(false)
  expect(yield* a.isCurrent(key, final)).toBe(true)
})))

it("on a cold reload, a resource found only in durable storage is also revalidated", () => run(Effect.gen(function* () {
  const previousTab = yield* DataCache.make
  yield* previousTab.read("feed", { ...readOptions, load: Effect.succeed("old main"), schema: Schema.String })
  yield* previousTab.read("feed#detail", { ...readOptions, load: Effect.succeed("old resource"), schema: Schema.String })
  let mainRequests = 0, resourceRequests = 0
  const page = Route.define("/feed", {
    id: "feed", key: () => "feed", persist: { data: Schema.String, resources: { detail: Schema.String } },
    load: () => Effect.sync(() => { mainRequests++; return "new main" }),
    resources: () => ({ detail: Effect.sync(() => { resourceRequests++; return "new resource" }) }),
  })
  const memory = yield* NavigationBackend.makeMemory("https://app.test/feed", { activation: "reload" })
  const cache = yield* DataCache.make
  const router = yield* Router.make({ routes: [page] }).pipe(
    Effect.provideService(NavigationBackend.NavigationBackend, memory.backend), Effect.provideService(DataCache.DataCache, cache))
  yield* Effect.sleep("20 millis")
  const screen = router.snapshot().screen
  expect(mainRequests).toBe(1)
  expect({ resourceRequests, resource: screen._tag === "Ready" && screen.resources.detail })
    .toEqual({ resourceRequests: 1, resource: { _tag: "Ready", value: "new resource" } })
})))

it("an entry's visit metadata with an obsolete data version is discarded on F5 when required", () => run(Effect.gen(function* () {
  const cache = yield* DataCache.make
  yield* cache.set(key, "new")
  const page = Route.define("/edit", { id: "edit", key: () => key, visit: Schema.Struct({ selected: Schema.String }),
    persist: { data: Schema.String }, load: () => Effect.succeed("new") })
  const memory = yield* NavigationBackend.makeMemory("https://app.test/edit", { activation: "reload", state: {
    "effect-router": { data: { href: "/edit", key, version: 0, value: "old" }, visit: { selected: "deleted row" } },
  }})
  const router = yield* Router.make({ routes: [page] }).pipe(
    Effect.provideService(NavigationBackend.NavigationBackend, memory.backend), Effect.provideService(DataCache.DataCache, cache))
  yield* Effect.sleep("10 millis")
  const screen = router.snapshot().screen
  expect(screen._tag === "Ready" && screen.data).toBe("new")
  expect(screen._tag === "Ready" && screen.visit).toBe(null)
})))

it.each([
  ["HTTP window exhausted", "max-age=0", "exhausted"],
  ["key explicitly expired", "max-age=3600", "expire"],
  ["HTTP SWR", "max-age=0, stale-while-revalidate=60", "swr"],
  ["key marked stale", "max-age=3600", "invalidate"],
])("%s: refreshing known data asks the fetch to revalidate", (_, cacheControl, step) => run(Effect.gen(function* () {
  const modes: Array<RequestCache | undefined> = []
  const route = Route.define("/docs", { id: "docs", key: () => "doc", freshness: "http",
    load: ({ cache, respond }) => Effect.sync(() => {
      modes.push(cache)
      respond?.(new Headers({ "cache-control": cacheControl }))
      return modes.length
    }),
  })
  const home = Route.define("/", { id: "home", load: () => Effect.succeed("home") })
  const memory = yield* NavigationBackend.makeMemory("https://app.test/")
  const cache = yield* DataCache.make
  const router = yield* Router.make({ routes: [home, route] }).pipe(
    Effect.provideService(NavigationBackend.NavigationBackend, memory.backend), Effect.provideService(DataCache.DataCache, cache))
  yield* router.navigate("/docs")
  yield* router.navigate("/")
  yield* Effect.sleep("5 millis")
  if (step === "expire") yield* cache.expire(["doc"])
  if (step === "invalidate") yield* cache.invalidate("doc")
  yield* router.navigate("/docs")
  yield* Effect.sleep("10 millis")
  expect(modes).toEqual(["default", "no-cache"])
})))
