// What ServerRouter.handler asks its caller for: the routes' services and what the
// request Layer needs, but never the store and history it builds for each request.
import { Context, Effect, Layer, Schema } from "effect"
import { parseHTML } from "../support/html"
import { expect, it } from "@effect/vitest"
import { Query, Route } from "../../src"
import { Store } from "../../src/advanced"
import * as Navigation from "../../src/navigation"
import { ServerRouter } from "../../src/server"
import { WebRouter } from "../../src/web"
import { routerOf } from "../support/router"
import { DocumentShell, served } from "../support/served"
import { testCache } from "../support/defaults"
import { headless } from "../support/headless"

class Headline extends Query.Service<Headline>()("ssr-requirements/Headline", { success: Schema.String }) {}
const page = Route.define({ id: "home", query: () => Route.query(Headline, {}) })
const site = WebRouter.define({
  router: routerOf([{ path: "/", route: page }]),
  pages: { home: { views: { ready: ({ document, data }) => document.createTextNode(data) } } },
})

/** A request Layer built over the request's own store and history: it says which it got. */
const handle = served(
  ServerRouter.handler(site, {
    cache: testCache,
    requestLayer: () =>
      Headline.toLayer(
        Effect.gen(function* () {
          const store = yield* Store.Store
          const navigation = yield* Navigation.Navigation
          return () => Effect.map(navigation.currentUrl, (url) => `${url.pathname} ${typeof store.read}`)
        }),
      ).pipe(Layer.merge(headless)),
  }),
  DocumentShell.layerDom({
    template: "<html><body><main id=view></main></body></html>",
    parse: (html) => parseHTML(html),
  }),
)

// Nothing left for the caller: the store and the history are the handler's own.
export const closed: Effect.Effect<Response> = handle(new Request("https://ssr.test/"))

it.effect("builds a request Layer over the request's own store and history, with nothing from the caller", () =>
  Effect.gen(function* () {
    const response = yield* closed
    expect(response.status).toBe(200)
    expect(yield* Effect.promise(() => response.text())).toContain("/ function")
  }),
)

class Edition extends Context.Service<Edition, string>()("ssr-requirements/Edition") {}

// A service the request Layer needs that the handler does not build is still asked for.
const needing = served(
  ServerRouter.handler(site, {
    cache: testCache,
    requestLayer: () => Headline.toLayer(Effect.map(Edition, (edition) => () => Effect.succeed(edition))),
  }),
  DocumentShell.layerDom({
    template: "<html><body><main id=view></main></body></html>",
    parse: (html) => parseHTML(html),
  }),
)
// @ts-expect-error Edition is the caller's to give.
export const open: Effect.Effect<Response> = needing(new Request("https://ssr.test/"))

class Writes extends Context.Service<Writes, { readonly save: Effect.Effect<void> }>()("ssr-requirements/Writes") {}
class Reader extends Context.Service<Reader, string>()("ssr-requirements/Reader") {}

// A route whose action writes through a service only the browser has.
const editable = Route.define({
  id: "editable",
  query: () => Route.query(Headline, {}),
  actions: ({ action }) => ({ save: action({ run: () => Effect.flatMap(Writes, (writes) => writes.save) }) }),
})
const drawing = served(
  ServerRouter.handler(
    WebRouter.define({
      router: routerOf([{ path: "/", route: editable }]),
      pages: { editable: { views: { ready: ({ document, data }) => document.createTextNode(data) } } },
    }),
    {
      cache: testCache,
      requestLayer: () => Headline.toLayer(() => Effect.succeed("editable")).pipe(Layer.merge(headless)),
    },
  ),
  DocumentShell.layerDom({
    template: "<html><body><main id=view></main></body></html>",
    parse: (html) => parseHTML(html),
  }),
)
// The server draws it, and runs no action: nothing is asked for the action's writes.
export const readsOnly: Effect.Effect<Response> = drawing(new Request("https://ssr.test/"))

// The server never executes a client-only loader.
const reading = Route.define({ id: "reading", load: () => Effect.map(Reader, (reader) => reader) })
const readingHandler = served(
  ServerRouter.handler(
    WebRouter.define({
      router: routerOf([{ path: "/", route: reading }]),
      pages: { reading: { views: { ready: ({ document, data }) => document.createTextNode(data) } } },
    }),
    { cache: testCache },
  ),
  DocumentShell.layerDom({
    template: "<html><body><main id=view></main></body></html>",
    parse: (html) => parseHTML(html),
  }),
)
export const loadNeeds: Effect.Effect<Response> = readingHandler(new Request("https://ssr.test/")).pipe(
  Effect.provide(headless),
)

it.effect("draws a route whose action needs a service only the browser has, without it", () =>
  Effect.gen(function* () {
    const response = yield* readsOnly
    expect(response.status).toBe(200)
    expect(yield* Effect.promise(() => response.text())).toContain("editable")
  }),
)
