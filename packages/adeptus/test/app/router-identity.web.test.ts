// @vitest-environment happy-dom
// Each router is a service of its own, named by its class and typed by its tree: a
// service asks for `Shop` without importing a page, two routers live in one graph
// (the same tree too), each over its own history and root, each takes only its own
// tree's actions, and each goes when its mount closes.
import { Context, Effect, Exit, Layer, Schema, Scope } from "effect"
import { expect, expectTypeOf, it } from "vitest"
import { Query, Route, Router, Session } from "../../src"
import { Renderer, Store } from "../../src/advanced"
import * as Navigation from "../../src/navigation"
import { Dom, WebRouter } from "../../src/web"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

class Price extends Query.Service<Price>()("test/identity/Price", {
  args: { sku: Schema.String },
  success: Schema.Number,
}) {
  /** A fetcher that holds something while its Layer lives, and says when it lets go. */
  static readonly held = (released: Array<string>) =>
    this.toLayer(
      Effect.acquireRelease(
        Effect.succeed(({ sku }: { readonly sku: string }) => Effect.succeed(sku.length)),
        () => Effect.sync(() => released.push("price")),
      ),
    )
}

const sku = Schema.Struct({ sku: Schema.String })
const home = Route.define({ id: "home", load: () => Effect.succeed("shop home") })
const product = Route.define({
  id: "product",
  params: sku,
  query: ({ params }) => Route.query(Price, { sku: params.sku }),
  actions: ({ action }) => ({ buy: action({ run: ({ params }) => Effect.succeed(`bought ${params.sku}`) }) }),
})
const users = Route.define({
  id: "users",
  load: () => Effect.succeed("users"),
  actions: ({ action }) => ({ ban: action({ run: () => Effect.succeed("banned") }) }),
})

class Shop extends Router.Service<Shop>()(
  "test/identity/Shop",
  Route.tree([
    { path: "/", route: home },
    { path: "/products/:sku", route: product },
  ]),
) {}
class Admin extends Router.Service<Admin>()("test/identity/Admin", Route.tree([{ path: "/users", route: users }])) {}
// The same tree, another router.
class Mirror extends Router.Service<Mirror>()("test/identity/Mirror", Shop.tree) {}

/** A service written against the shop's router alone: no app, no page, no mount. */
class Cart extends Context.Service<
  Cart,
  {
    readonly linkTo: (sku: string) => string
    readonly showing: Effect.Effect<string | null>
  }
>()("test/identity/Cart") {
  static readonly layer = Layer.effect(
    Cart,
    Effect.gen(function* () {
      const shop = yield* Shop
      return {
        linkTo: (sku: string) => shop.tree.href(product, { sku }),
        showing: Effect.map(shop.state, (state) => state.screen.routeId),
      }
    }),
  )
}

const shopApp = WebRouter.define({
  router: Shop,
  pages: {
    home: { views: { ready: (props) => props.document.createTextNode(props.data) } },
    product: { views: { ready: (props) => props.document.createTextNode(`${props.params.sku} costs ${props.data}`) } },
  },
})
const mirrorApp = WebRouter.define({
  router: Mirror,
  pages: {
    home: { views: { ready: (props) => props.document.createTextNode(props.data) } },
    product: { views: { ready: (props) => props.document.createTextNode(`${props.params.sku} costs ${props.data}`) } },
  },
})
const adminApp = WebRouter.define({
  router: Admin,
  pages: { users: { views: { ready: (props) => props.document.createTextNode(props.data) } } },
})

/** A history, a store and a document of its own, at `url`. */
const platformAt = (url: string) =>
  Layer.mergeAll(
    Navigation.layerMemory(url),
    Layer.fresh(layerMemory),
    Dom.layer({ document, base: () => new URL(url) }),
  )

const shows = (root: HTMLElement, text: string) => Effect.promise(() => expect.poll(() => root.textContent).toBe(text))

it("mounts two routers of one tree and a third in one graph, each over its own history and root, and lets them all go on close", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const released: Array<string> = []
      const roots = {
        shop: document.createElement("main"),
        mirror: document.createElement("main"),
        admin: document.createElement("main"),
      }
      const graph = Layer.mergeAll(
        Cart.layer.pipe(
          Layer.provideMerge(
            WebRouter.layer(shopApp, { root: roots.shop }).pipe(
              Layer.provide(platformAt("https://shop.test/products/abc")),
            ),
          ),
        ),
        WebRouter.layer(mirrorApp, { root: roots.mirror }).pipe(Layer.provide(platformAt("https://shop.test/"))),
        WebRouter.layer(adminApp, { root: roots.admin }).pipe(Layer.provide(platformAt("https://admin.test/users"))),
      ).pipe(Layer.provide(Price.held(released)), Layer.provide(headless))
      expectTypeOf(graph).toExtend<Layer.Layer<Shop | Mirror | Admin | Cart, unknown, never>>()

      const scope = yield* Scope.make()
      const context = yield* Layer.buildWithScope(graph, scope)
      yield* shows(roots.shop, "abc costs 3")
      yield* shows(roots.mirror, "shop home")
      yield* shows(roots.admin, "users")

      const shop = Context.get(context, Shop)
      const mirror = Context.get(context, Mirror)
      expect(shop).not.toBe(mirror)
      // The mirror moves over its own history: the shop and the admin stay where they are.
      yield* mirror.navigate("/products/xy")
      yield* shows(roots.mirror, "xy costs 2")
      expect(roots.shop.textContent).toBe("abc costs 3")
      expect(roots.admin.textContent).toBe("users")

      // The service written against Shop reads the shop's router, not the mirror's.
      const cart = Context.get(context, Cart)
      expect(cart.linkTo("q")).toBe("/products/q")
      yield* shop.navigate("/")
      yield* shows(roots.shop, "shop home")
      expect(yield* cart.showing).toBe("home")
      expect(Context.get(context, Mirror.Drawing).snapshot().screen.routeId).toBe("product")

      // Closed, every mount empties its root and what its loaders held is let go.
      expect(released).toEqual([])
      yield* Scope.close(scope, Exit.void)
      expect([roots.shop.textContent, roots.mirror.textContent, roots.admin.textContent]).toEqual(["", "", ""])
      expect(released).toEqual(["price"])
    }),
  ))

it("in the core too: two routers of one tree, one graph, each over its own history", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const released: Array<string> = []
      const graph = Layer.merge(
        Shop.layer.pipe(Layer.provide(Navigation.layerMemory("https://shop.test/products/a"))),
        Mirror.layer.pipe(Layer.provide(Navigation.layerMemory("https://shop.test/"))),
      ).pipe(Layer.provide(Price.held(released)), Layer.provide(Layer.merge(layerMemory, headless)))
      const scope = yield* Scope.make()
      const context = yield* Layer.buildWithScope(graph, scope)
      const mirror = Context.get(context, Mirror)
      yield* Context.get(context, Shop.FirstScreen).firstScreen
      yield* Context.get(context, Mirror.FirstScreen).firstScreen
      const shown = () => [
        Context.get(context, Shop.Drawing).snapshot().screen.routeId,
        Context.get(context, Mirror.Drawing).snapshot().screen.routeId,
      ]
      expect(shown()).toEqual(["product", "home"])
      yield* mirror.navigate("/products/bcd")
      expect(shown()).toEqual(["product", "product"])
      const bought: string = yield* mirror.act(product, "buy", "/products/bcd")
      expect(bought).toBe("bought bcd")
      yield* Scope.close(scope, Exit.void)
      expect(released).toEqual(["price"])
    }),
  ))

it("takes only its own tree's actions, and asks for what its loaders need", () => {
  const acting = Effect.gen(function* () {
    const shop = yield* Shop
    const admin = yield* Admin
    const bought: string = yield* shop.act(product, "buy", "/products/a")
    const banned: string = yield* admin.act(users, "ban", "/users")
    // @ts-expect-error The shop's route is no route of the admin's tree.
    yield* admin.act(product, "buy", "/products/a")
    // @ts-expect-error Nor is the admin's intent one of the shop's routes.
    yield* shop.act(product, "ban", "/products/a")
    return [bought, banned]
  })
  expectTypeOf(acting).toExtend<Effect.Effect<Array<string>, unknown, Shop | Admin>>()

  // Each router's Layer asks for what its loaders need, besides its history, store and session.
  expectTypeOf(Shop.layer).toExtend<
    Layer.Layer<
      Router.Faces<Shop>,
      unknown,
      Price | Navigation.Navigation | Store.Ports | Session.SessionIdentity | Renderer.Renderer
    >
  >()
  expectTypeOf(Admin.layer).toExtend<
    Layer.Layer<
      Router.Faces<Admin>,
      unknown,
      Navigation.Navigation | Store.Ports | Session.SessionIdentity | Renderer.Renderer
    >
  >()
  // @ts-expect-error Without Price the shop is not whole.
  const whole: Layer.Layer<Shop, unknown, Navigation.Navigation | Store.Ports | Session.SessionIdentity> = Shop.layer
  expect(whole).toBe(Shop.layer)
})

it("gives app code its Navigator alone, and its renderer's and host's faces under keys of their own", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const scope = yield* Scope.make()
      const context = yield* Layer.buildWithScope(
        Shop.layer.pipe(
          Layer.provide(Navigation.layerMemory("https://shop.test/products/a")),
          Layer.provide(Price.held([])),
          Layer.provide(Layer.merge(layerMemory, headless)),
        ),
        scope,
      )
      const shop = Context.get(context, Shop)
      // What `yield* Shop` gives reads and moves the router, and nothing a renderer or a host uses.
      expect(Object.keys(shop).sort()).toEqual(
        [
          "act",
          "back",
          "block",
          "changes",
          "forward",
          "navigate",
          "preload",
          "reload",
          "state",
          "store",
          "submit",
          "tree",
          "urlAt",
        ].sort(),
      )
      expect(shop).not.toHaveProperty("snapshot")
      expect(shop).not.toHaveProperty("firstScreen")
      expect([Shop.Drawing.key, Shop.FirstScreen.key]).toEqual([
        "test/identity/Shop/Drawing",
        "test/identity/Shop/FirstScreen",
      ])
      // The other two, each under its own key, are of the same router.
      yield* Context.get(context, Shop.FirstScreen).firstScreen
      expect(Context.get(context, Shop.Drawing).snapshot().screen.routeId).toBe("product")
      yield* shop.navigate("/")
      expect(Context.get(context, Shop.Drawing).snapshot().screen.routeId).toBe("home")
      expect((yield* shop.state).screen.routeId).toBe("home")
      // A router's faces are its own: the mirror's keys are not the shop's.
      expect(Context.getOption(context, Mirror.Drawing)._tag).toBe("None")
      yield* Scope.close(scope, Exit.void)
    }),
  ))

it("types each face by the key that gives it", () => {
  const appCode = Effect.gen(function* () {
    const shop = yield* Shop
    // @ts-expect-error The Navigator has no snapshot: it is the renderer's.
    shop.snapshot
    // @ts-expect-error Nor the first screen: it is the host's.
    shop.firstScreen
    return yield* shop.state
  })
  expectTypeOf(appCode).toExtend<Effect.Effect<unknown, never, Shop>>()
  const renderer = Effect.map(Shop.Drawing, (drawing) => drawing.snapshot().screen.routeId)
  expectTypeOf(renderer).toExtend<Effect.Effect<"home" | "product" | null, never, Router.DrawingOf<Shop>>>()
  const host = Effect.flatMap(Shop.FirstScreen, (firstScreen) => firstScreen.firstScreen)
  expectTypeOf(host).toExtend<Effect.Effect<void, never, Router.FirstScreenOf<Shop>>>()
  // @ts-expect-error The shop's Drawing is not the admin's.
  const crossed: Effect.Effect<unknown, never, Router.DrawingOf<Admin>> = renderer
  expect(crossed).toBe(renderer)
})
