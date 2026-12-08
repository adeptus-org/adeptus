// @vitest-environment happy-dom
// From the Effect audit of 454e357: a route's identity, from the routes to the views.
import { Context, Effect, Exit, Layer, Option } from "effect"
import { expect, it } from "vitest"
import { Route, Session } from "../src/router"
import type { RoutesOf, TreeEntry } from "../src/router"
import { Navigation } from "../src/router/advanced"
import { InvalidPages, WebRouter } from "../src/router/web"
import type { PagesOf } from "../src/router/web"
import { routerOf } from "./support/router"

const text = (value: string) => document.createTextNode(value)

const build = <A, E, I>(layer: Layer.Layer<I, E>, use: Effect.Effect<A, unknown, I>) =>
  Effect.runPromise(Effect.exit(Effect.scoped(Effect.flatMap(Layer.build(layer), (context) => Effect.provide(use, context)))))

const platform = (url: string) => WebRouter.platform({ storage: "memory", navigation: Navigation.layerMemory(url) })

it("reads the router only by the service it was built as: another tree with the same ids is another router", async () => {
  const number = Route.define({ id: "n", load: () => Effect.succeed(42) })
  const record = Route.define({ id: "n", load: () => Effect.succeed({ title: "t" }) })
  const built = WebRouter.define({ router: routerOf([{ path: "/", route: number }]), pages: { n: { views: { ready: (props) => text(String(props.data)) } } } })
  // Another tree with the same ids: not the one the router was built with.
  const other = WebRouter.define({ router: routerOf([{ path: "/", route: record }]), pages: { n: { views: { ready: (props) => text(props.data.title) } } } })
  const layer = WebRouter.layer(built, { root: document.createElement("main") }).pipe(Layer.provide(platform("https://app.test/")))
  expect(Exit.isSuccess(await build(Layer.provide(layer, Session.anonymous), built.router))).toBe(true)
  const context = await Effect.runPromise(Effect.scoped(Layer.build(Layer.provide(layer, Session.anonymous))))
  expect(Option.isNone(Context.getOption(context, other.router))).toBe(true)
  // @ts-expect-error The mount gives `built`'s router: `other`'s is another service.
  void build(Layer.provide(layer, Session.anonymous), other.router)
})

it("refuses two routes of the tree with one id, children included", async () => {
  const child = Route.define({ id: "same", load: () => Effect.succeed(1) })
  const layout = Route.define({ id: "layout", load: () => Effect.succeed(0) })
  const top = Route.define({ id: "same", load: () => Effect.succeed("c") })
  // A record cannot hold two pages under one id: the types say so, and so does the mount
  // of a tree typed too wide to tell.
  const routes: ReadonlyArray<TreeEntry> = [{ path: "/a", layout, children: [{ path: "b", route: child }] }, { path: "/c", route: top }]
  const pages = { layout: { views: { ready: () => text("layout") } }, same: { views: { ready: () => text("same") } } }
  const exit = await build(
    Layer.provide(WebRouter.layer(WebRouter.define({ router: routerOf(routes), pages: pages as PagesOf<RoutesOf<typeof routes>> }), { root: document.createElement("main") })
      .pipe(Layer.provide(platform("https://app.test/c"))), Session.anonymous),
    Effect.void,
  )
  const failure = Exit.isFailure(exit) && exit.cause.reasons[0]?._tag === "Fail" ? exit.cause.reasons[0].error : null
  expect(failure).toBeInstanceOf(InvalidPages)
  expect(failure).toMatchObject({ shared: ["same"] })
})

// A page's views are its route's: another route's do not compile (checked by tsc).
export function pagesKeepTheirTypes() {
  const a = Route.define({ id: "a", load: () => Effect.succeed(42) })
  const b = Route.define({ id: "b", load: () => Effect.succeed({ title: "t" }) })
  const app = WebRouter.define({ router: routerOf([{ path: "/a", route: a }, { path: "/b", route: b }]), pages: { a: { views: { ready: (props) => text(String(props.data)) } }, b: { views: { ready: (props) => text(props.data.title) } } } })
  const viewsOfB = { ready: (props: { readonly data: { readonly title: string } }) => text(props.data.title) }
  // @ts-expect-error `a` gives a number; `b`'s views read a title.
  WebRouter.define({ router: routerOf([{ path: "/a", route: a }, { path: "/b", route: b }]), pages: { a: { views: viewsOfB }, b: { views: viewsOfB } } })
  return app
}
