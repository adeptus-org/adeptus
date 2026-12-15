// @vitest-environment happy-dom
// Who owns a web router's store: each its own by default, two mounted in one graph
// (one MemoMap) never read each other's entries; the same one, shared deliberately,
// when the app gives it to both.
import { Effect, Layer, Option, Schema, SubscriptionRef } from "effect"
import { expect, it } from "vitest"
import { Query, Route, Session } from "../../src"
import * as Navigation from "../../src/navigation"
import { Dom, Page, start, WebRouter } from "../../src/web"
import type { Renderer } from "../../src/advanced"
import { Window } from "happy-dom"
import { routerOf, wholeRouter } from "../support/router"
import * as Caches from "../../src/cache"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

const mount = (text: string, root: HTMLElement) => {
  const home = Route.define({ id: "home", load: () => Effect.succeed(text) })
  return WebRouter.layer(
    WebRouter.define({
      router: routerOf([{ path: "/", route: home }]),
      pages: { home: { views: { ready: (props) => document.createTextNode(props.data) } } },
    }),
    { root },
  ).pipe(Layer.provide(WebRouter.platform({ navigation: Navigation.layerMemory("https://app.test/") })))
}

it.each([
  { mode: "default", options: {}, policy: "private, max-age=60", reads: 1 },
  { mode: "default", options: {}, policy: "private, max-age=0, must-revalidate", reads: 2 },
  { mode: "default", options: {}, policy: "no-cache", reads: 2 },
  { mode: "default", options: {}, policy: "no-store", reads: 2 },
  { mode: "opt-out", options: { cache: Caches.none }, policy: "private, max-age=60", reads: 2 },
])("start ($mode) respects $policy when returning to a route", async ({ options, policy, reads }) => {
  let fetches = 0
  const greeting = Query.define("test/web-platform/greeting", {
    success: Schema.String,
    fetch: (_, { respond }) =>
      Effect.sync(() => {
        respond(new Headers({ "cache-control": policy }))
        return `hello ${++fetches}`
      }),
  })
  const home = Route.define({ id: "home", query: () => Route.query(greeting, {}) })
  const away = Route.define({ id: "away" })
  const site = WebRouter.define({
    router: routerOf([
      { path: "/", route: home },
      { path: "/away", route: away },
    ]),
    pages: {
      home: { views: { ready: Page.template(home, (props, ui) => ui.el("p", {}, props.data)) } },
      away: { views: { ready: () => document.createTextNode("away") } },
    },
  })
  const root = document.createElement("main")
  const app = await start(site, { root, navigation: Navigation.layerMemory("https://app.test/"), ...options })
  try {
    await expect.poll(() => root.textContent).toBe("hello 1")
    await app.navigate("/away")
    expect(root.textContent).toBe("away")
    await app.navigate("/")
    await expect.poll(() => root.textContent).toBe(`hello ${reads}`)
    expect(fetches).toBe(reads)
  } finally {
    await app.dispose()
  }
})

it("reuses a fresh load by address until the session changes", async () => {
  const identity = await Effect.runPromise(SubscriptionRef.make("alice"))
  let reads = 0
  const account = Route.define({
    params: Schema.Struct({ tab: Schema.String }),
    load: ({ params }) => Effect.map(SubscriptionRef.get(identity), (user) => `${user} ${params.tab} ${++reads}`),
  })
  const site = WebRouter.define({
    router: routerOf([{ path: "/:tab", route: account }]),
    pages: { "/:tab": { views: { ready: (props) => document.createTextNode(props.data) } } },
  })
  const root = document.createElement("main")
  const app = await start(site, {
    root,
    navigation: Navigation.layerMemory("https://app.test/profile"),
    session: Session.fromRef(identity),
  })
  try {
    await expect.poll(() => root.textContent).toBe("alice profile 1")
    await app.navigate("/settings")
    expect(root.textContent).toBe("alice settings 2")
    await app.navigate("/profile")
    expect(root.textContent).toBe("alice profile 1")
    await Effect.runPromise(SubscriptionRef.set(identity, "bob"))
    await expect.poll(() => root.textContent).toBe("bob profile 3")
  } finally {
    await app.dispose()
  }
})

/** What a router draws in, from the platform the app gives: its own history and document. */
const platformOf = (start: string) =>
  Layer.mergeAll(Navigation.layerMemory(start), Dom.layer({ document, base: () => new URL(start) }))

it("two web routers built over one MemoMap each read from a store of their own", () =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const one = document.createElement("main")
        const two = document.createElement("main")
        const memo = yield* Layer.makeMemoMap
        const scope = yield* Effect.scope
        yield* Layer.buildWithMemoMap(mount("uno", one), memo, scope)
        yield* Layer.buildWithMemoMap(mount("dos", two), memo, scope)
        yield* Effect.promise(() => expect.poll(() => [one.textContent, two.textContent]).toEqual(["uno", "dos"]))
      }).pipe(Effect.scoped),
      headless,
    ),
  ))

it("two routers given one store share its entries, and so does whoever else reads it", () =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        let fetches = 0
        class Greeting extends Query.Service<Greeting>()("test/web-platform/Greeting", {
          success: Schema.String,
          staleTime: "1 minute",
        }) {
          static readonly layer = this.toLayer(() => Effect.sync(() => `hola ${++fetches}`))
        }
        const home = Route.define({ id: "home", query: () => Route.query(Greeting, {}) })
        const routes = [{ path: "/", route: home }] as const
        const site = WebRouter.define({
          router: routerOf(routes),
          pages: { home: { views: { ready: (props) => document.createTextNode(props.data) } } },
        })
        const one = document.createElement("main")
        const two = document.createElement("main")
        const app = (root: HTMLElement) =>
          WebRouter.layer(site, { root }).pipe(Layer.provide(platformOf("https://app.test/")))
        // The app's graph: one store, given to both routers and to the test, which plays a panel.
        const context = yield* Layer.build(
          Layer.merge(Layer.fresh(app(one)), Layer.fresh(app(two))).pipe(
            Layer.provideMerge(Layer.merge(layerMemory, Greeting.layer)),
          ),
        )
        yield* Effect.promise(() =>
          expect.poll(() => [one.textContent, two.textContent, fetches]).toEqual(["hola 1", "hola 1", 1]),
        )
        // A panel given the same store reads the entry the routers loaded, without a fetch.
        expect(yield* Greeting.get({}).pipe(Effect.provide(context))).toBe("hola 1")
        expect(fetches).toBe(1)
      }).pipe(Effect.scoped),
      headless,
    ),
  ))

it("a renderer made over the mount's views table draws every screen", () =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const calls: Array<string> = []
        const home = Route.define({ id: "home", load: () => Effect.succeed("casa") })
        const other = Route.define({ id: "other", load: () => Effect.succeed("otra") })
        const ready = (props: { readonly data: string }) => document.createTextNode(props.data)
        const root = document.createElement("main")
        const renderer = (
          views: { readonly prepare: Renderer.RendererShape["prepare"] },
          transitions: Renderer.RendererShape,
        ): Renderer.RendererShape => ({
          prepare: (target) =>
            Effect.andThen(
              Effect.sync(() => calls.push(`prepare ${target.routeIds.join("/")}`)),
              views.prepare(target),
            ),
          show: (change, apply) =>
            Effect.andThen(
              Effect.sync(() => calls.push(`show ${change.cause}`)),
              transitions.show(change, apply),
            ),
        })
        const site = WebRouter.define({
          router: routerOf([
            { path: "/", route: home },
            { path: "/otra", route: other },
          ]),
          pages: {
            home: { views: { ready } },
            other: { views: { ready } },
          },
        })
        const context = yield* Layer.build(
          WebRouter.layer(site, { root, renderer }).pipe(
            Layer.provide(Layer.merge(platformOf("https://app.test/"), layerMemory)),
          ),
        )
        const router = yield* wholeRouter(site.router).pipe(Effect.provide(context))
        yield* router.firstScreen
        yield* router.navigate("/otra")
        expect(root.textContent).toBe("otra")
        expect(calls).toEqual(["prepare home", "show first", "prepare other", "show navigation"])
      }).pipe(Effect.scoped),
      headless,
    ),
  ))

it("a router drawn in another window's document keeps what it holds in the storage it is given, that window's", () =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        class Kept extends Query.Service<Kept>()("test/web-platform/Kept", {
          success: Schema.String,
          staleTime: "1 minute",
        }) {
          static readonly layer = this.toLayer(() => Effect.succeed("guardado"))
        }
        const home = Route.define({ id: "home", query: () => Route.query(Kept, {}) })
        const other = new Window({ url: "https://app.test/" })
        // happy-dom declares its own Document interface. Check the document in its own realm.
        const isOtherDocument = (value: unknown): value is Document => value instanceof other.HTMLDocument
        const otherDocument: unknown = other.document
        if (!isOtherDocument(otherDocument)) throw new Error("Expected the other window's document")
        const root = otherDocument.createElement("main")
        sessionStorage.clear()
        yield* Layer.build(
          WebRouter.layer(
            WebRouter.define({
              router: routerOf([{ path: "/", route: home }]),
              pages: { home: { views: { ready: (props) => props.document.createTextNode(props.data) } } },
            }),
            { root },
          ).pipe(
            Layer.provide(Kept.layer),
            // The other window's document, and that window's storage for its cache.
            Layer.provide(
              WebRouter.platform({
                document: otherDocument,
                navigation: Navigation.layerMemory("https://app.test/"),
                cache: Caches.sessionStorageOf(Option.getOrThrow(Option.fromNullishOr(otherDocument.defaultView))),
              }),
            ),
          ),
        )
        yield* Effect.promise(() => expect.poll(() => root.textContent).toBe("guardado"))
        expect([other.sessionStorage.length > 0, sessionStorage.length]).toEqual([true, 0])
      }).pipe(Effect.scoped),
      headless,
    ),
  ))
