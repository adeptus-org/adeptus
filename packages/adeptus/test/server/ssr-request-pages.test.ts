// Pages made for each request: a view captures the same instance of a request's
// service as the queries of that request read.
import { Context, Effect, Layer, Schema } from "effect"
import { parseHTML } from "../support/html"
import { expect, it } from "@effect/vitest"
import { Query, Route } from "../../src"
import { ServerRouter } from "../../src/server"
import { WebRouter } from "../../src/web"
import { routerOf } from "../support/router"
import { DocumentShell, served } from "../support/served"
import { testCache } from "../support/defaults"
import { headless } from "../support/headless"

class I18n extends Context.Service<I18n, { readonly instance: number; readonly hello: string }>()(
  "ssr-request-pages/I18n",
) {}

class Greeting extends Query.Service<Greeting>()("ssr-request-pages/Greeting", { success: Schema.String }) {
  static readonly layer = this.toLayer(
    Effect.map(I18n, (i18n) => () => Effect.succeed(`${i18n.hello}#${i18n.instance}`)),
  )
}

const home = Route.define({ id: "home", query: () => Route.query(Greeting, {}) })

const greetings = new Map([
  ["en", "hello"],
  ["es", "hola"],
])
const instances = { made: 0 }
const i18nFor = (request: Request) =>
  Layer.effect(
    I18n,
    Effect.acquireRelease(
      Effect.sync(() => ({
        instance: ++instances.made,
        hello: greetings.get(new URL(request.url).searchParams.get("lang") ?? "es") ?? "hola",
      })),
      () => Effect.void,
    ),
  )

// The pages, made with the request's I18n: each view captures the instance its request has.
const HomeRouter = routerOf([{ path: "/", route: home }])
const app = WebRouter.define({
  router: HomeRouter,
  pages: Effect.map(I18n, (i18n) => ({
    home: { views: { ready: ({ document, data }) => document.createTextNode(`[${data}|view#${i18n.instance}]`) } },
  })),
})

const handle = served(
  ServerRouter.handler(app, {
    cache: testCache,
    requestLayer: (request) => Greeting.layer.pipe(Layer.provideMerge(i18nFor(request)), Layer.merge(headless)),
  }),
  DocumentShell.layerDom({
    template: "<html><body><main id=view></main></body></html>",
    parse: (html) => parseHTML(html),
  }),
)

// The request Layer gives what the pages are made with: nothing is left for the caller.
export const closed: (request: Request) => Effect.Effect<Response> = handle

it.effect("serves two languages at once, each view with the instance its query read", () =>
  Effect.gen(function* () {
    const text = (lang: string) =>
      Effect.provide(handle(new Request("https://ssr.test/?lang=" + lang)), headless).pipe(
        Effect.flatMap((response) => Effect.promise(() => response.text())),
      )
    const [es, en] = yield* Effect.all([text("es"), text("en")], { concurrency: "unbounded" })
    const drawn = (html: string) => html.match(/\[(\w+)#(\d+)\|view#(\d+)\]/)!
    const [, esWord, esQuery, esView] = drawn(es)
    const [, enWord, enQuery, enView] = drawn(en)
    expect([esWord, enWord]).toEqual(["hola", "hello"])
    expect(esQuery).toBe(esView)
    expect(enQuery).toBe(enView)
    expect(esQuery).not.toBe(enQuery)
  }),
)

class Theme extends Context.Service<Theme, string>()("ssr-request-pages/Theme") {}
const themed = WebRouter.define({
  router: HomeRouter,
  pages: Effect.map(Theme, (theme) => ({
    home: { views: { ready: ({ document }) => document.createTextNode(theme) } },
  })),
})
const needing = served(
  ServerRouter.handler(themed, {
    cache: testCache,
    requestLayer: (request) => Greeting.layer.pipe(Layer.provideMerge(i18nFor(request)), Layer.merge(headless)),
  }),
  DocumentShell.layerDom({
    template: "<html><body><main id=view></main></body></html>",
    parse: (html) => parseHTML(html),
  }),
)
// @ts-expect-error What the pages need and the request Layer does not give is the caller's.
export const open: (request: Request) => Effect.Effect<Response> = needing
