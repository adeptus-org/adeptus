// What ServerRouter.handler asks its caller for: the routes' services and what the
// request Layer needs, but never the store and history it builds for each request.
import { Context, Effect, Schema } from "effect"
import { parseHTML } from "linkedom"
import { expect, it } from "vitest"
import { Query, Route } from "../src/router"
import { Navigation, Store } from "../src/router/advanced"
import { ServerRouter } from "../src/router/server"
import { Page } from "../src/router/web"

class Headline extends Query.Service<Headline>()("ssr-requirements/Headline", { success: Schema.String }) {}
const page = Route.define("/", { id: "home", load: () => Route.query(Headline, {}) })
const pages = [Page.of(page, { views: { ready: ({ document, data }) => document.createTextNode(data) } })]

/** A request Layer built over the request's own store and history: it says which it got. */
const handle = ServerRouter.handler({
  routes: [page],
  pages,
  template: "<html><body><main id=view></main></body></html>",
  dom: (html) => parseHTML(html),
  requestLayer: () =>
    Headline.toLayer(Effect.gen(function*() {
      const store = yield* Store.Store
      const navigation = yield* Navigation.Navigation
      return () => Effect.succeed(`${navigation.currentUrl().pathname} ${typeof store.read}`)
    })),
})

// Nothing left for the caller: the store and the history are the handler's own.
export const closed: Effect.Effect<Response> = handle(new Request("https://ssr.test/"))

it("builds a request Layer over the request's own store and history, with nothing from the caller", async () => {
  const response = await Effect.runPromise(closed)
  expect(response.status).toBe(200)
  expect(await response.text()).toContain("/ function")
})

class Edition extends Context.Service<Edition, string>()("ssr-requirements/Edition") {}

// A service the request Layer needs that the handler does not build is still asked for.
const needing = ServerRouter.handler({
  routes: [page],
  pages,
  template: "<html><body><main id=view></main></body></html>",
  dom: (html) => parseHTML(html),
  requestLayer: () => Headline.toLayer(Effect.map(Edition, (edition) => () => Effect.succeed(edition))),
})
// @ts-expect-error Edition is the caller's to give.
export const open: Effect.Effect<Response> = needing(new Request("https://ssr.test/"))
