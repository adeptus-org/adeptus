// C17: Query.placeholder projects provisional client-only data from cached queries while
// confirming in the background, never enters the cache, transitions to Failed if fetch
// fails, and is never used during SSR.
import { Deferred, Effect, Layer, Option, Schema } from "effect"
import { expect, it } from "vitest"
import { Query, Route, Router } from "../src"
import { Navigation, Store } from "../src/advanced"
import * as Caches from "../src/cache"
import { ServerRouter } from "../src/server"
import { Page, WebRouter } from "../src/web"
import { testCache } from "./support/defaults"
import { headless } from "./support/headless"
import { routerOf } from "./support/router"
import { DocumentShell, served } from "./support/served"

class NotFound extends Schema.TaggedError<NotFound>()("NotFound", { slug: Schema.String }) {}

const Item = Schema.Struct({ slug: Schema.String, collection: Schema.String, label: Schema.String })
const Catalog = Schema.Array(Item)

it("commits immediately with placeholder data, does not cache it, and updates in place on confirmation", () =>
  Effect.runPromise(Effect.gen(function*() {
    const confirm = yield* Deferred.make<ReadonlyArray<typeof Item.Type>>()
    const fetchStarted = yield* Deferred.make<void>()

    const allCatalog = Query.define("test/placeholder/all", {
      success: Catalog,
      staleTime: "1 minute",
      fetch: () => Effect.succeed([
        { slug: "hammer", collection: "tools", label: "Hammer (cached)" },
        { slug: "mug", collection: "desk", label: "Mug (cached)" },
      ]),
    })

    const byCollection = Query.define("test/placeholder/collection", {
      args: { slug: Schema.String },
      success: Catalog,
      error: NotFound,
      staleTime: "1 minute",
      placeholder: ({ args, peek }) =>
        Option.map(peek(allCatalog, {}), (items) => items.filter((item) => item.collection === args.slug)),
      fetch: () => Effect.andThen(Deferred.succeed(fetchStarted, undefined), Deferred.await(confirm)),
    })

    const home = Route.define({ id: "home", load: () => Route.query(allCatalog, {}) })
    const collection = Route.define({
      id: "collection",
      params: Schema.Struct({ slug: Schema.String }),
      load: ({ params }) => Route.query(byCollection, params),
    })
    const routes = Route.tree([
      { path: "/", route: home },
      { path: "/collections/:slug", route: collection },
    ])

    const router = yield* Router.make({ routes })
    yield* router.firstScreen

    // Navigate to /collections/tools while `byCollection` fetch is still blocked on `confirm`.
    yield* router.navigate("/collections/tools")
    const provisional = router.snapshot().screen
    expect(provisional._tag).toBe("Ready")
    if (provisional._tag !== "Ready" || provisional.routeId !== "collection") throw new Error("expected ready collection")
    expect(provisional.data).toEqual([{ slug: "hammer", collection: "tools", label: "Hammer (cached)" }])

    // Provisional data must NOT be stored in the cache.
    const collectionKey = yield* byCollection.keyOfEffect({ slug: "tools" })
    expect(Option.isNone(router.store.peek(collectionKey))).toBe(true)

    // Wait for background confirmation fetch to start, then resolve with authoritative data.
    yield* Deferred.await(fetchStarted)
    yield* Deferred.succeed(confirm, [{ slug: "hammer", collection: "tools", label: "Hammer (confirmed)" }])

    // Screen updates in place (same screenId) and cache now holds the confirmed answer.
    yield* Effect.promise(() => expect.poll(() => {
      const s = router.snapshot().screen
      return s._tag === "Ready" && s.routeId === "collection" ? s.data[0]?.label : undefined
    }).toBe("Hammer (confirmed)"))
    const confirmed = router.snapshot().screen
    expect(confirmed.screenId).toBe(provisional.screenId)
    expect(Option.isSome(router.store.peek(collectionKey))).toBe(true)
  }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(Store.ports(Caches.memory), Navigation.layerMemory("https://app.test/"), headless)))))

it("transitions to Failed when background confirmation fails after showing placeholder", () =>
  Effect.runPromise(Effect.gen(function*() {
    const confirm = yield* Deferred.make<void>()

    const allCatalog = Query.define("test/placeholder/fail-all", {
      success: Catalog,
      staleTime: "1 minute",
      fetch: () => Effect.succeed([{ slug: "hammer", collection: "tools", label: "Hammer" }]),
    })

    const byCollection = Query.define("test/placeholder/fail-collection", {
      args: { slug: Schema.String },
      success: Catalog,
      error: NotFound,
      staleTime: "1 minute",
      placeholder: ({ args, peek }) =>
        Option.map(peek(allCatalog, {}), (items) => items.filter((item) => item.collection === args.slug)),
      fetch: ({ slug }) => Effect.andThen(Deferred.await(confirm), Effect.fail(new NotFound({ slug }))),
    })

    const home = Route.define({ id: "home", load: () => Route.query(allCatalog, {}) })
    const collection = Route.define({
      id: "collection",
      params: Schema.Struct({ slug: Schema.String }),
      load: ({ params }) => Route.query(byCollection, params),
    })
    const routes = Route.tree([
      { path: "/", route: home },
      { path: "/collections/:slug", route: collection },
    ])

    const router = yield* Router.make({ routes })
    yield* router.firstScreen

    yield* router.navigate("/collections/missing")
    expect(router.snapshot().screen._tag).toBe("Ready")

    // Confirm fails with NotFound -> screen transitions to Failed instead of keeping the placeholder.
    yield* Deferred.succeed(confirm, undefined)
    yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Failed"))
    const screen = router.snapshot().screen
    expect(screen._tag).toBe("Failed")
    if (screen._tag === "Failed" && screen.error._tag === "LoadFailed") {
      expect(screen.error.error).toBeInstanceOf(NotFound)
    }
  }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(Store.ports(Caches.memory), Navigation.layerMemory("https://app.test/"), headless)))))

it("never uses placeholder during SSR: always awaits the authoritative fetch", async () => {
  let placeholderCalled = false
  const byCollection = Query.define("test/placeholder/ssr-collection", {
    args: { slug: Schema.String },
    success: Schema.String,
    error: NotFound,
    placeholder: () => {
      placeholderCalled = true
      return Option.some("provisional")
    },
    fetch: ({ slug }) => slug === "missing" ? Effect.fail(new NotFound({ slug })) : Effect.succeed(`real:${slug}`),
  })
  const collection = Route.define({
    id: "collection",
    params: Schema.Struct({ slug: Schema.String }),
    load: ({ params }) => Route.query(byCollection, params),
  })
  const app = WebRouter.define({
    router: routerOf([{ path: "/collections/:slug", route: collection }]),
    pages: {
      collection: { views: { ready: Page.template(collection, (page, ui) => ui.el("p", {}, page.data)) } },
    },
  })
  const handle = served(
    ServerRouter.handler(app, {
      cache: testCache,
      status: ({ screen }) => screen._tag === "Failed" ? Option.some(404) : Option.none(),
    }),
    DocumentShell.layer("<html><body><main><!--router-view--></main><!--router-tail--></body></html>"),
  )

  const okRes = await Effect.runPromise(Effect.provide(handle(new Request("https://app.test/collections/tools")), headless))
  expect(okRes.status).toBe(200)
  expect(await okRes.text()).toContain("real:tools")

  const missRes = await Effect.runPromise(Effect.provide(handle(new Request("https://app.test/collections/missing")), headless))
  expect(missRes.status).toBe(404)
  expect(placeholderCalled).toBe(false)
})
