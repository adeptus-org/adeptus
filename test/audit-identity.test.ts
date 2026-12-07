// @vitest-environment happy-dom
// From the Effect audit of 454e357: a route's identity, from the routes to the views.
import { Effect, Exit, Layer } from "effect"
import { expect, it } from "vitest"
import { Route } from "../src/router"
import { Navigation } from "../src/router/advanced"
import { InvalidPages, Page, RoutesMismatch, WebRouter } from "../src/router/web"

const text = (value: string) => document.createTextNode(value)

const build = <A, E>(layer: Layer.Layer<WebRouter, E>, use: Effect.Effect<A, unknown, WebRouter>) =>
  Effect.runPromise(Effect.exit(Effect.scoped(Effect.flatMap(Layer.build(layer), (context) => Effect.provide(use, context)))))

it("reads the router typed only by the routes it was built with", async () => {
  const number = Route.define("/", { id: "n", load: () => Effect.succeed(42) })
  const record = Route.define("/", { id: "n", load: () => Effect.succeed({ title: "t" }) })
  const layer = WebRouter.layer({
    routes: [number],
    pages: [Page.of(number, { views: { ready: (props) => text(String(props.data)) } })],
    root: document.createElement("main"),
  }).pipe(Layer.provide(WebRouter.platform({ storage: "memory", navigation: Navigation.layerMemory("https://app.test/") })))
  expect(Exit.isSuccess(await build(layer, WebRouter.typed([number])))).toBe(true)
  const other = await build(layer, WebRouter.typed([record]))
  expect(Exit.isFailure(other) && other.cause.reasons[0]?._tag === "Die" && other.cause.reasons[0].defect).toBeInstanceOf(RoutesMismatch)
})

it("refuses two routes of the tree with one id, children included", async () => {
  const child = Route.define("/a/b", { id: "same", load: () => Effect.succeed(1) })
  const layout = Route.define("/a", { id: "layout", load: () => Effect.succeed(0), children: [child] })
  const top = Route.define("/c", { id: "same", load: () => Effect.succeed("c") })
  const exit = await build(
    WebRouter.layer({
      routes: [layout, top],
      pages: [
        Page.of(layout, { views: { ready: () => text("layout") } }),
        Page.of(child, { views: { ready: (props) => text(String(props.data)) } }),
        Page.of(top, { views: { ready: (props) => text(props.data) } }),
      ],
      root: document.createElement("main"),
    }).pipe(Layer.provide(WebRouter.platform({ storage: "memory", navigation: Navigation.layerMemory("https://app.test/c") }))),
    Effect.void,
  )
  const failure = Exit.isFailure(exit) && exit.cause.reasons[0]?._tag === "Fail" ? exit.cause.reasons[0].error : null
  expect(failure).toBeInstanceOf(InvalidPages)
  expect(failure).toMatchObject({ shared: ["same"] })
})

// A page's views are its route's: another route's do not compile (checked by tsc).
export function pagesKeepTheirTypes() {
  const a = Route.define("/a", { id: "a", load: () => Effect.succeed(42) })
  const b = Route.define("/b", { id: "b", load: () => Effect.succeed({ title: "t" }) })
  const pageB = Page.of(b, { views: { ready: (props) => text(props.data.title) } })
  // @ts-expect-error `a` gives a number; `b`'s views read a title.
  Page.of(a, { views: pageB.views })
  return pageB
}
