// What a layout provides: built in its level's scope after its guard, one instance
// while the layout stays on screen, seen by its children's loads and actions, released
// when the layout goes, refused as the route's error when it cannot be built, and on a
// server held by the request.
import { Context, Deferred, Effect, Exit, Fiber, Layer, Option, Schema } from "effect"
import { expect, it } from "vitest"
import { Query, Route, Router } from "../../src"
import type { MatchId } from "../../src"
import * as Navigation from "../../src/navigation"
import { ServerRouter } from "../../src/server"
import { Page, WebRouter } from "../../src/web"
import { layerMemory, testCache } from "../support/defaults"
import { headless } from "../support/headless"
import { routerOf } from "../support/router"
import { DocumentShell, served } from "../support/served"

class Drawer extends Context.Service<Drawer, { readonly id: number; open: boolean }>()("test/provides/Drawer") {}
class Viewer extends Context.Service<Viewer, string>()("test/provides/Viewer") {}
class Broken extends Schema.TaggedError<Broken>()("Broken", {}) {}

const app = Layer.merge(layerMemory, Navigation.layerMemory("https://example.test/"))
const home = Route.define({ id: "home", load: () => Effect.succeed("home") })

/** A Drawer layer that counts what it builds and says when one is released. */
const drawers = () => {
  const built: Array<{ readonly id: number; open: boolean }> = []
  const released: Array<number> = []
  const layer = Layer.effect(
    Drawer,
    Effect.acquireRelease(
      Effect.sync(() => {
        const drawer = { id: built.length + 1, open: false }
        built.push(drawer)
        return drawer
      }),
      (drawer) =>
        Effect.sync(() => {
          released.push(drawer.id)
        }),
    ),
  )
  return { built, released, layer }
}

it("one instance while the layout stays, seen by each child's load and action, released when it goes", () =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const { built, released, layer } = drawers()
        const entered = yield* Deferred.make<void>()
        const allow = yield* Deferred.make<void>()
        const a = Route.define({ id: "a", load: () => Effect.map(Drawer, (drawer) => drawer.id) })
        const b = Route.define({
          id: "b",
          load: () => Effect.map(Drawer, (drawer) => drawer.id),
          actions: ({ action }) => ({
            open: action({
              run: () =>
                Effect.gen(function* () {
                  const drawer = yield* Drawer
                  drawer.open = true
                  yield* Deferred.succeed(entered, undefined)
                  yield* Deferred.await(allow)
                  return drawer.id
                }),
            }),
          }),
        })
        const shop = Route.define({ id: "shop", load: () => Effect.void, provides: layer })
        const router = yield* Router.make({
          routes: Route.tree([
            { path: "/", route: home },
            {
              path: "/shop",
              layout: shop,
              children: [
                { path: "a", route: a },
                { path: "b", route: b },
              ],
            },
          ]),
        })
        yield* router.firstScreen
        yield* router.navigate("/shop/a")
        expect(router.snapshot().screen).toMatchObject({ _tag: "Ready", data: 1 })
        yield* router.navigate("/shop/b")
        expect(router.snapshot().screen).toMatchObject({ _tag: "Ready", data: 1 })
        // The action runs with the same instance, and holds it past the layout's leaving.
        const action = yield* Effect.forkChild(router.act(b, "open", "/shop/b"))
        yield* Deferred.await(entered)
        const before = router.snapshot().screen
        if (before._tag !== "Ready") throw new Error("expected a ready screen")
        expect(built).toEqual([{ id: 1, open: true }])
        yield* router.navigate("/")
        expect(released).toEqual([])
        expect(Option.isNone(router.servicesOf(before))).toBe(true)
        yield* Deferred.succeed(allow, undefined)
        expect(yield* Fiber.join(action)).toBe(1)
        expect(released).toEqual([1])
        // Coming back builds it again, from its initial state. (The page's data is still
        // fresh in the store, so its load does not run: only the level is built anew.)
        yield* router.navigate("/shop/a")
        expect(built.map((drawer) => drawer.open)).toEqual([true, false])
        expect(released).toEqual([1])
      }).pipe(Effect.scoped, Effect.provide(app)),
      headless,
    ),
  ))

it("a retained snapshot cannot look up a layout's services after it leaves the screen", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { layer, released } = drawers()
      const shop = Route.define({ id: "shop", provides: layer })
      const page = Route.define({ id: "item", load: () => Effect.map(Drawer, (drawer) => drawer.id) })
      const router = yield* Router.make({
        routes: Route.tree([
          { path: "/", route: home },
          { path: "/shop", layout: shop, index: page },
        ]),
      })
      yield* router.firstScreen
      yield* router.navigate("/shop")
      const saved = router.snapshot().screen
      if (saved._tag !== "Ready") throw new Error("expected a ready screen")
      const lookup = () => [saved, ...saved.layouts].map((part) => Option.isSome(router.servicesOf(part)))
      expect(lookup()).toEqual([true, true])
      yield* router.navigate("/")
      expect(released).toEqual([1])
      expect(lookup()).toEqual([false, false])
      yield* router.navigate("/shop")
      expect(lookup()).toEqual([false, false])
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(app, headless))),
  ))

it("builds a composed Layer after its layout guard", () =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const order: Array<string> = []
        const signIn = () =>
          Effect.sync(() => {
            order.push("guard")
          })
        const viewer = Layer.effect(
          Viewer,
          Effect.sync(() => {
            order.push("user")
            return "ada"
          }),
        )
        const greeting = Layer.effect(
          Drawer,
          Effect.map(Viewer, (viewer) => {
            order.push(`provide for ${viewer}`)
            return { id: 1, open: false }
          }),
        )
        const child = Route.define({ id: "child", load: () => Effect.map(Drawer, (drawer) => drawer.id) })
        const account = Route.define({
          id: "account",
          load: () => Effect.void,
          guard: signIn,
          provides: greeting.pipe(Layer.provideMerge(viewer)),
        })
        const router = yield* Router.make({
          routes: Route.tree([
            { path: "/", route: home },
            { path: "/account", layout: account, children: [{ path: "child", route: child }] },
          ]),
        })
        yield* router.firstScreen
        yield* router.navigate("/account/child")
        expect(router.snapshot().screen).toMatchObject({ _tag: "Ready", data: 1 })
        expect(order).toEqual(["guard", "user", "provide for ada"])
      }).pipe(Effect.scoped, Effect.provide(app)),
      headless,
    ),
  ))

it("a Layer that cannot be built refuses its branch with its own error, and nothing under it loads", () =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const loaded: Array<string> = []
        const broken = Layer.effect(Drawer, Effect.fail(new Broken()))
        const child = Route.define({
          id: "child",
          load: () => Effect.map(Drawer, (drawer) => (loaded.push("child"), drawer.id)),
        })
        const shop = Route.define({
          id: "shop",
          load: () =>
            Effect.sync(() => {
              loaded.push("shop")
            }),
          provides: broken,
          onLoadError: (_: Broken) => "destination",
        })
        const router = yield* Router.make({
          routes: Route.tree([
            { path: "/", route: home },
            { path: "/shop", layout: shop, children: [{ path: "child", route: child }] },
          ]),
        })
        yield* router.firstScreen
        yield* Effect.exit(router.navigate("/shop/child"))
        const screen = router.snapshot().screen
        expect(screen._tag).toBe("Failed")
        expect(JSON.stringify(screen)).toContain("Broken")
        expect(loaded).toEqual([])
      }).pipe(Effect.scoped, Effect.provide(app)),
      headless,
    ),
  ))

it("on a server, is built for the request, read by the page, and released when the response ends", async () => {
  const { built, released, layer } = drawers()
  // A server draws what queries read: this one reads the level's Drawer.
  const label = Query.define("test/provides/label", {
    success: Schema.String,
    fetch: () => Effect.map(Drawer, (drawer) => `drawer ${drawer.id}`),
  })
  const frame = Query.define("test/provides/frame", { success: Schema.Null, fetch: () => Effect.succeed(null) })
  const page = Route.define({ id: "page", query: () => Route.query(label, {}) })
  const shop = Route.define({ id: "shop", query: () => Route.query(frame, {}), provides: layer })
  const site = WebRouter.define({
    router: routerOf([{ path: "/shop", layout: shop, children: [{ path: "page", route: page }] }]),
    pages: {
      shop: { views: { ready: Page.template(shop, (_p, ui) => ui.el("section", { "data-router-outlet": "" })) } },
      page: { views: { ready: Page.template(page, (p, ui) => ui.el("p", {}, p.data)) } },
    },
  })
  const handle = served(
    ServerRouter.handler(site, { cache: testCache }),
    DocumentShell.layer("<html><body><main><!--router-view--></main><!--router-tail--></body></html>"),
  )
  const exit = await Effect.runPromiseExit(
    Effect.provide(
      Effect.flatMap(handle(new Request("https://app.test/shop/page")), (response) =>
        Effect.promise(() => response.text()),
      ),
      headless,
    ),
  )
  expect(Exit.isSuccess(exit) && exit.value).toContain("drawer 1")
  expect(built.length).toBe(1)
  expect(released).toEqual([1])
})

it("each part on screen is drawn with its level's services: the layout's own, and its page's", () =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const viewer = Layer.succeed(Viewer, "ada")
        const child = Route.define({ id: "child", load: () => Effect.succeed("child") })
        const shop = Route.define({
          id: "shop",
          load: () => Effect.void,
          provides: Layer.merge(viewer, Layer.succeed(Drawer, { id: 7, open: false })),
        })
        const router = yield* Router.make({
          routes: Route.tree([
            { path: "/", route: home },
            { path: "/shop", layout: shop, children: [{ path: "child", route: child }] },
          ]),
        })
        yield* router.firstScreen
        // The home page sits under no layout: it is drawn with the app's services alone.
        const homeScreen = router.snapshot().screen
        const homeServices = homeScreen._tag === "Ready" ? router.servicesOf(homeScreen) : Option.none()
        expect(Option.map(homeServices, (services) => Option.isSome(Context.getOption(services, Drawer)))).toEqual(
          Option.some(false),
        )
        yield* router.navigate("/shop/child")
        const screen = router.snapshot().screen
        if (screen._tag !== "Ready") throw new Error("expected a ready screen")
        const read = (part: { readonly matchId: MatchId }) =>
          Option.map(router.servicesOf(part), (services) => ({
            drawer: Option.map(Context.getOption(services, Drawer), (drawer) => drawer.id),
            viewer: Context.getOption(services, Viewer),
          }))
        const expected = Option.some({ drawer: Option.some(7), viewer: Option.some("ada") })
        expect(read(screen.layouts[0]!)).toEqual(expected)
        expect(read(screen)).toEqual(expected)
      }).pipe(Effect.scoped, Effect.provide(app)),
      headless,
    ),
  ))
