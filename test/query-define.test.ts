// Queries made with `define`: their fetch is their own, its services read where the
// query is read. No Layer per query, no list of them for the app to keep.
import { Context, Deferred, Effect, Exit, Fiber, Layer, Schema } from "effect"
import { parseHTML } from "linkedom"
import { describe, expect, expectTypeOf, it, vi } from "vitest"
import { Query, Route, Router } from "../src/router"
import type { ServicesOf } from "../src/router"
import { Navigation, Store } from "../src/router/advanced"
import { ServerRouter } from "../src/router/server"
import { WebRouter } from "../src/router/web"

class Unavailable extends Schema.TaggedError<Unavailable>()("Unavailable", {}) {}
const Card = Schema.Struct({ id: Schema.String, title: Schema.String })
type Card = typeof Card.Type

class Api extends Context.Service<Api, {
  readonly list: (q: string) => Effect.Effect<ReadonlyArray<Card>, Unavailable>
  readonly owner: (id: string) => Effect.Effect<string>
}>()("query-define/Api") {}

const CatalogList = Query.define("query-define/CatalogList", {
  args: { q: Schema.String },
  success: Schema.Array(Card),
  error: Unavailable,
  staleTime: "10 seconds",
  tags: () => ["projects"],
  fetch: ({ q }) => Effect.flatMap(Api, (api) => api.list(q)),
})

const atlas: Card = { id: "1", title: "Atlas" }

describe("types and the services a fetch reads", () => {
  it("runs the real query over a fake API and a store of its own, and asks for the API in its type", async () => {
    const list = vi.fn((_q: string) => Effect.succeed([atlas]))
    const TestApi = Layer.mock(Api, { list })
    const result = await Effect.runPromise(CatalogList.get({ q: "atlas" }).pipe(Effect.provide(Layer.merge(TestApi, Store.layerMemory))))
    expect(result).toEqual([atlas])
    expect(list).toHaveBeenCalledWith("atlas")
    // What `get` asks for: the API the fetch reads, and the store.
    expectTypeOf(CatalogList.get({ q: "" })).toEqualTypeOf<Effect.Effect<ReadonlyArray<Card>, Unavailable | import("../src/router").InvalidQueryArgs, Api | Store.Store>>()
    // @ts-expect-error Without the API the read does not run.
    const unprovided: Effect.Effect<ReadonlyArray<Card>, unknown, Store.Store> = CatalogList.get({ q: "" })
    void unprovided
  })

  it("types its fetch by its schemas", () => {
    Query.define("query-define/typed", {
      args: { q: Schema.String },
      success: Schema.String,
      fetch: ({ q }) => {
        expectTypeOf(q).toEqualTypeOf<string>()
        return Effect.succeed(q)
      },
    })
    Query.define("query-define/wrong-result", {
      args: { q: Schema.String },
      success: Schema.String,
      // @ts-expect-error The fetch gives a number where `success` is a string.
      fetch: () => Effect.succeed(1),
    })
    Query.define("query-define/wrong-error", {
      success: Schema.String,
      // @ts-expect-error An error its `error` schema does not say.
      fetch: () => Effect.fail(new Unavailable()),
    })
    // @ts-expect-error Its arguments are `args`'.
    CatalogList.get({ query: "atlas" })
    // A fetch that reads nothing asks the app for nothing.
    const plain = Query.define("query-define/plain", { success: Schema.Number, fetch: () => Effect.succeed(1) })
    const route = Route.define({ id: "plain", load: () => Route.query(plain, {}) })
    expectTypeOf<ServicesOf<typeof route>>().toEqualTypeOf<never>()
    const listing = Route.define({ id: "listing", load: () => Route.query(CatalogList, { q: "" }) })
    expectTypeOf<ServicesOf<typeof listing>>().toEqualTypeOf<Api>()
  })
})

describe("one load shared, whoever reads", () => {
  it("two readers of one entry at once make one fetch", async () => {
    let fetches = 0
    const TestApi = Layer.mock(Api, { list: () => Effect.sync(() => (fetches++, [atlas])).pipe(Effect.delay("10 millis")) })
    const [a, b] = await Effect.runPromise(
      Effect.all([CatalogList.get({ q: "x" }), CatalogList.get({ q: "x" })], { concurrency: 2 }).pipe(Effect.provide(Layer.merge(TestApi, Store.layerMemory))),
    )
    expect([a, b]).toEqual([[atlas], [atlas]])
    expect(fetches).toBe(1)
  })

  it("a reader that leaves leaves the load to the one still waiting", async () => {
    const gate = await Effect.runPromise(Deferred.make<void>())
    let fetches = 0
    const TestApi = Layer.mock(Api, { list: () => Effect.andThen(Deferred.await(gate), Effect.sync(() => (fetches++, [atlas]))) })
    const result = await Effect.runPromise(Effect.gen(function*() {
      const first = yield* Effect.forkChild(CatalogList.get({ q: "left" }))
      const second = yield* Effect.forkChild(CatalogList.get({ q: "left" }))
      yield* Effect.yieldNow
      yield* Fiber.interrupt(first)
      yield* Deferred.succeed(gate, undefined)
      return yield* Fiber.join(second)
    }).pipe(Effect.provide(Layer.merge(TestApi, Store.layerMemory))))
    expect(result).toEqual([atlas])
    expect(fetches).toBe(1)
  })

  it("a query built from others asks again when a part is made old", async () => {
    const owners = new Map([["1", "Lucía"]])
    const OwnerOf = Query.define("query-define/OwnerOf", {
      args: { id: Schema.String },
      success: Schema.String,
      staleTime: "1 minute",
      fetch: ({ id }) => Effect.flatMap(Api, (api) => api.owner(id)),
    })
    const Titled = Query.define("query-define/Titled", {
      args: { id: Schema.String },
      success: Schema.String,
      staleTime: "1 minute",
      fetch: ({ id }) => Effect.map(OwnerOf.get({ id }), (owner) => `${id} by ${owner}`).pipe(Effect.orDie),
    })
    // What it asks for is what its parts read.
    expectTypeOf(Titled.get({ id: "1" })).toEqualTypeOf<Effect.Effect<string, import("../src/router").InvalidQueryArgs, Api | Store.Store>>()
    const TestApi = Layer.mock(Api, { owner: (id) => Effect.sync(() => owners.get(id) ?? "nobody") })
    const [before, after] = await Effect.runPromise(Effect.gen(function*() {
      const before = yield* Titled.get({ id: "1" })
      owners.set("1", "Tomás")
      yield* OwnerOf.invalidate({ id: "1" })
      yield* Effect.sleep("10 millis")
      return [before, yield* Titled.get({ id: "1" })]
    }).pipe(Effect.provide(Layer.merge(TestApi, Store.layerMemory))))
    expect(before).toBe("1 by Lucía")
    expect(after).toBe("1 by Tomás")
  })
})

describe("in a router", () => {
  const ProjectOf = Query.define("query-define/ProjectOf", {
    args: { id: Schema.String },
    success: Schema.Struct({ id: Schema.String, artwork: Schema.String }),
    staleTime: "1 minute",
    fetch: ({ id }) => Effect.succeed({ id, artwork: "atlas" }),
  })

  it("draws the page while a slow resource loads, and the resource arrives by itself", async () => {
    const gate = await Effect.runPromise(Deferred.make<void>())
    const NotesOf = Query.define("query-define/NotesOf", {
      args: { artwork: Schema.String },
      success: Schema.Array(Schema.String),
      staleTime: "1 minute",
      fetch: () => Effect.andThen(Deferred.await(gate), Effect.succeed(["a note"])),
    })
    const project = Route.define({
      id: "project",
      params: Schema.Struct({ id: Schema.String }),
      load: ({ params }) => Route.query(ProjectOf, { id: params.id }),
      resources: ({ data }) => ({ notes: Route.query(NotesOf, { artwork: data.artwork }) }),
    })
    await Effect.runPromise(Effect.gen(function*() {
      const memory = yield* Navigation.makeMemory("https://app.test/p/1")
      const router = yield* Router.make({ routes: Route.tree([{ path: "/p/:id", route: project }]) })
        .pipe(Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)))
      yield* router.firstScreen
      const shown = router.snapshot().screen
      expect(shown._tag === "Ready" && shown.resources.notes._tag).toBe("Loading")
      yield* Deferred.succeed(gate, undefined)
      yield* Effect.promise(() => expect.poll(() => {
        const screen = router.snapshot().screen
        return screen._tag === "Ready" && screen.resources.notes._tag
      }).toBe("Ready"))
    }).pipe(Effect.scoped, Effect.provide(Store.layerMemory)))
  })

  it("reads what a guard gave the branch", async () => {
    class Language extends Context.Service<Language, string>()("query-define/Language") {}
    const Greeting = Query.define("query-define/Greeting", {
      args: { language: Schema.String },
      success: Schema.String,
      staleTime: "1 minute",
      fetch: () => Effect.map(Language, (language) => `hola in ${language}`),
    })
    const greeted = Route.define({
      id: "greeted",
      guards: [Route.guard(Effect.succeed(Context.make(Language, "es")))],
      load: () => Route.query(Greeting, { language: "es" }),
    })
    // The guard gives the language: the app is not asked for it.
    const tree = Route.tree([{ path: "/", route: greeted }])
    expectTypeOf(tree).toEqualTypeOf<import("../src/router").RouteTree<typeof greeted, never, never, never>>()
    await Effect.runPromise(Effect.gen(function*() {
      const router = yield* Router.make({ routes: tree })
      yield* router.firstScreen
      const screen = router.snapshot().screen
      expect(screen._tag === "Ready" && screen.data).toBe("hola in es")
    }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(Store.layerMemory, Navigation.layerMemory("https://app.test/")))))
  })

  it("draws on a server with each request's own services, two at once", async () => {
    class Region extends Context.Service<Region, string>()("query-define/Region") {}
    const Price = Query.define("query-define/Price", {
      args: { region: Schema.String },
      success: Schema.String,
      fetch: ({ region }) => Effect.map(Region, (own) => `${region}:${own}`),
    })
    const priced = Route.define({
      id: "priced",
      search: Schema.Struct({ region: Schema.String }),
      load: ({ search }) => Route.query(Price, { region: search.region }),
    })
    const app = WebRouter.define({
      routes: [{ path: "/", route: priced }],
      pages: { priced: { views: { ready: (props) => props.document.createTextNode(`[${props.data}]`) } } },
    })
    const handle = ServerRouter.handler(app, {
      template: `<!doctype html><html><body><main id="view"></main></body></html>`,
      dom: parseHTML,
      requestLayer: (request) => Layer.succeed(Region, new URL(request.url).searchParams.get("region") ?? "none"),
    })
    const [eu, us] = await Promise.all(["eu", "us"].map((region) =>
      Effect.runPromise(Effect.flatMap(handle(new Request(`https://app.test/?region=${region}`)), (response) => Effect.promise(() => response.text())))))
    expect(eu).toContain("[eu:eu]")
    expect(us).toContain("[us:us]")
    expect(eu).toContain('"rendered":true')
  })
})

it("each store holds its own entries: a read over a new one fetches again", async () => {
  let fetches = 0
  const TestApi = Layer.mock(Api, { list: () => Effect.sync(() => (fetches++, [atlas])) })
  const read = CatalogList.get({ q: "closing" }).pipe(Effect.provide(Layer.merge(TestApi, Store.layerMemory)))
  expect(Exit.isSuccess(await Effect.runPromiseExit(read))).toBe(true)
  expect(Exit.isSuccess(await Effect.runPromiseExit(read))).toBe(true)
  expect(fetches).toBe(2)
})
