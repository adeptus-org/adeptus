import { Context, Effect, Layer, Option, Redacted, Schema, SchemaGetter } from "effect"
import { expect, expectTypeOf, it } from "@effect/vitest"
import { Query, Route, Router, type ReadServicesOf, type ReadServicesOfTree } from "../../src"
import * as Navigation from "../../src/navigation"
import { ServerRouter } from "../../src/server"
import { ServerPayload } from "../../src/internal"
import { WebRouter } from "../../src/web"
import { layerMemory, testCache } from "../support/defaults"
import { headless } from "../support/headless"
import { parseHTML, payloadText } from "../support/html"
import { routerOf } from "../support/router"
import { DocumentShell, served } from "../support/served"

const shell = DocumentShell.layerDom({ template: "<html><body><main id=view></main></body></html>", parse: parseHTML })
const decode = Schema.decodeUnknownSync(Schema.fromJsonString(ServerPayload))
class Reader extends Context.Service<Reader, string>()("test/ssr-loaders/Reader") {}
class Client extends Context.Service<Client, string>()("test/ssr-loaders/Client") {}

it.effect("shares one decoded branch across guards, SSR, initial state and each client activation", () =>
  Effect.gen(function* () {
    let decodes = 0
    let layouts = 0
    let pages = 0
    const id = Schema.String.pipe(
      Schema.decodeTo(Schema.String, {
        decode: SchemaGetter.transformEffect((value) =>
          Effect.sync(() => {
            decodes++
            return value
          }),
        ),
        encode: SchemaGetter.transform((value) => value),
      }),
    )
    const title = Query.define("test/ssr-loaders/title", {
      success: Schema.String,
      fetch: () =>
        Effect.sync(() => {
          pages++
          return "child"
        }),
    })
    const layout = Route.define({
      id: "parent",
      ssr: true,
      load: {
        success: Schema.BigInt,
        key: () => "app/parent",
        run: () =>
          Effect.map(Reader, (text) => {
            layouts++
            return BigInt(text)
          }),
      },
    })
    const page = Route.define({
      id: "page",
      params: Schema.Struct({ id }),
      guard: () => Effect.void,
      query: () => Route.query(title, {}),
    })
    const entries = [{ path: "/", layout, children: [{ path: ":id", route: page }] }] as const
    const tree = Route.tree(entries)
    expectTypeOf<ReadServicesOfTree<typeof tree>>().toEqualTypeOf<Reader>()
    const app = WebRouter.define({
      router: routerOf(entries),
      pages: {
        parent: {
          views: {
            ready: ({ document, data }) => {
              const frame = document.createElement("section")
              frame.append(String(data))
              const outlet = document.createElement("div")
              outlet.dataset.routerOutlet = ""
              frame.append(outlet)
              return frame
            },
          },
        },
        page: { views: { ready: ({ document, data, params }) => document.createTextNode(data + params.id) } },
      },
    })
    const url = "https://app.test/1"
    const handle = served(ServerRouter.handler(app, { cache: testCache }), shell)
    const response = yield* handle(new Request(url)).pipe(Effect.provide(headless), Effect.provideService(Reader, "42"))
    const html = yield* Effect.promise(() => response.text())
    const payload = decode(payloadText(html))
    expect(payload).toMatchObject({ rendered: true, screen: "Ready" })
    expect(html).toContain("child1")
    expect(decodes).toBe(1)
    yield* Effect.gen(function* () {
      const router = yield* Router.make({ routes: tree, hydrate: payload })
      yield* router.firstScreen
      expect(router.snapshot().screen).toMatchObject({ _tag: "Ready", layouts: [{ data: 42n, key: "app/parent" }] })
      expect({ decodes, layouts, pages }).toEqual({ decodes: 2, layouts: 1, pages: 1 })
      yield* router.navigate("/2")
      expect(decodes).toBe(3)
    }).pipe(
      Effect.provide(Layer.mergeAll(headless, layerMemory, Navigation.layerMemory(url), Layer.succeed(Reader, "0"))),
    )
  }),
)

it("requires an explicit transport declaration and retains guard requirements", () => {
  const local = Route.define({
    id: "local",
    load: { success: Schema.String, run: () => Effect.service(Client) },
    guard: () => Effect.asVoid(Reader),
  })
  expectTypeOf<ReadServicesOf<typeof local>>().toEqualTypeOf<Reader>()
  const child = Route.define({
    id: "child",
    ssr: true,
    load: { success: Schema.String, run: () => Effect.service(Client) },
  })
  const blocked = Route.tree([{ path: "/", layout: local, index: child }])
  expectTypeOf<ReadServicesOfTree<typeof blocked>>().toEqualTypeOf<Reader>()
  const privateChild = Route.define({ id: "private", load: () => Effect.service(Reader) })
  const blockedParent = Route.tree([{ path: "/", layout: child, index: privateChild }])
  expectTypeOf<ReadServicesOfTree<typeof blockedParent>>().toBeNever()
  const query = Query.define("test/ssr-loaders/remote", { success: Schema.String, fetch: () => Effect.service(Reader) })
  const remote = Route.define({ id: "remote", query: () => Route.query(query, {}) })
  expectTypeOf<ReadServicesOf<typeof remote>>().toEqualTypeOf<Reader>()
  const privateLoad = Route.define({
    id: "private-load",
    load: { success: Schema.String, error: Schema.String, run: () => Effect.service(Client) },
  })
  expectTypeOf<ReadServicesOf<typeof privateLoad>>().toBeNever()
  // @ts-expect-error A public loader needs an explicit success codec.
  Route.define({ id: "bad", ssr: true, load: () => Effect.succeed(0) })
  // @ts-expect-error A numeric load cannot be transported by a string codec.
  Route.define({ id: "bad", ssr: true, load: { success: Schema.String, run: () => Effect.succeed(0) } })
})

it.effect("never loads a redacted public codec on the server", () =>
  Effect.gen(function* () {
    let reads = 0
    const page = Route.define({
      id: "secret",
      ssr: true,
      load: {
        success: Schema.Redacted(Schema.String),
        run: () =>
          Effect.sync(() => {
            reads++
            return Redacted.make("sensitive")
          }),
      },
    })
    const app = WebRouter.define({
      router: routerOf([{ path: "/", route: page }]),
      pages: {
        secret: { views: { ready: ({ document }) => document.createTextNode("unreachable") } },
      },
    })
    const handle = served(ServerRouter.handler(app, { cache: testCache }), shell)
    const response = yield* handle(new Request("https://app.test/")).pipe(Effect.provide(headless))
    expect(decode(payloadText(yield* Effect.promise(() => response.text()))).screen).toBe("Loading")
    expect(reads).toBe(0)
  }),
)

it.effect("returns a loader redirect without entering a client-only destination", () =>
  Effect.gen(function* () {
    let reads = 0
    const from = Route.define({
      id: "from",
      ssr: true,
      load: { success: Schema.Never, run: () => Route.redirect("/client?q=1") },
    })
    const client = Route.define({
      id: "client",
      load: () =>
        Effect.sync(() => {
          reads++
          return "local"
        }),
    })
    const app = WebRouter.define({
      router: routerOf([
        { path: "/", route: from },
        { path: "/client", route: client },
      ]),
      pages: {
        from: { views: { ready: ({ document }) => document.createTextNode("unreachable") } },
        client: { views: { ready: ({ document }) => document.createTextNode("client") } },
      },
    })
    const handle = served(ServerRouter.handler(app, { cache: testCache }), shell)
    const response = yield* handle(new Request("https://app.test/")).pipe(Effect.provide(headless))
    expect(response.status).toBe(302)
    expect(response.headers.get("location")).toBe("https://app.test/client?q=1")
    expect(reads).toBe(0)
  }),
)

it.effect("answers a redirect with the status it was given, from a loader or a guard", () =>
  Effect.gen(function* () {
    const moved = Route.define({
      id: "moved",
      ssr: true,
      load: { success: Schema.Never, run: () => Route.redirectWith(301)("/new") },
    })
    const gone = Route.define({ id: "gone", guard: () => Route.redirectWith(308)("/new?from=guard") })
    const target = Route.define({
      id: "target",
      ssr: true,
      load: { success: Schema.String, run: () => Effect.succeed("new") },
    })
    const app = WebRouter.define({
      router: routerOf([
        { path: "/", route: moved },
        { path: "/gone", route: gone },
        { path: "/new", route: target },
      ]),
      pages: {
        moved: { views: { ready: ({ document }) => document.createTextNode("unreachable") } },
        gone: { views: { ready: ({ document }) => document.createTextNode("unreachable") } },
        target: { views: { ready: ({ document, data }) => document.createTextNode(data) } },
      },
    })
    const handle = served(ServerRouter.handler(app, { cache: testCache }), shell)
    const fromLoader = yield* handle(new Request("https://app.test/")).pipe(Effect.provide(headless))
    expect([fromLoader.status, fromLoader.headers.get("location")]).toEqual([301, "https://app.test/new"])
    const fromGuard = yield* handle(new Request("https://app.test/gone")).pipe(Effect.provide(headless))
    expect([fromGuard.status, fromGuard.headers.get("location")]).toEqual([308, "https://app.test/new?from=guard"])
  }),
)

it.effect("hydrates a declared tagged failure without repeating the loader", () =>
  Effect.gen(function* () {
    class Missing extends Schema.TaggedError<Missing>()("Missing", { id: Schema.BigInt }) {}
    let reads = 0
    const page = Route.define({
      id: "item",
      ssr: true,
      load: {
        success: Schema.Never,
        error: Missing,
        run: () =>
          Effect.suspend(() => {
            reads++
            return Effect.fail(new Missing({ id: 3n }))
          }),
      },
    })
    const entries = [{ path: "/", route: page }] as const
    const app = WebRouter.define({
      router: routerOf(entries),
      pages: {
        item: { views: { ready: ({ document }) => document.createTextNode("unreachable") } },
      },
    })
    const handle = served(ServerRouter.handler(app, { cache: testCache, status: () => Option.some(404) }), shell)
    const url = "https://app.test/"
    const response = yield* handle(new Request(url)).pipe(Effect.provide(headless))
    expect(response.status).toBe(404)
    const hydrate = decode(payloadText(yield* Effect.promise(() => response.text())))
    expect(hydrate.entries).toMatchObject([{ result: { _tag: "Failure", error: { _tag: "Missing", id: "3" } } }])
    yield* Effect.gen(function* () {
      const router = yield* Router.make({ routes: Route.tree(entries), hydrate })
      yield* router.firstScreen
      expect(router.snapshot().screen).toMatchObject({
        _tag: "Failed",
        error: { _tag: "LoadFailed", error: { _tag: "Missing", id: 3n } },
      })
      expect(reads).toBe(1)
    }).pipe(Effect.provide(Layer.mergeAll(headless, layerMemory, Navigation.layerMemory(url))))
  }),
)
