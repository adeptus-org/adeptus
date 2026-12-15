import { Cause, Deferred, Effect, Layer, Option, Queue, Schema, Stream } from "effect"
import { HttpRouter } from "effect/http"
import { expect, it, onTestFinished } from "@effect/vitest"
import { Query, Route, Router } from "../../src"
import { Store } from "../../src/advanced"
import * as Navigation from "../../src/navigation"
import { ServerRouter } from "../../src/server"
import { ServerPayload, type LateEntry } from "../../src/internal"
import { queryRoute } from "../../src/server/http"
import { Page, WebRouter } from "../../src/web"
import { memoryCache, testCache } from "../support/defaults"
import { payloadText } from "../support/html"
import { routerOf } from "../support/router"
import { DocumentShell, served } from "../support/served"
import { headless } from "../support/headless"

const request = () => new Request("https://app.test/")
const shell = DocumentShell.layer("<html><body><main><!--router-view--></main><!--router-tail--></body></html>")
const payload = Schema.decodeUnknownSync(Schema.fromJsonString(ServerPayload))

it.live("time to live runs while the layout loads", () =>
  Effect.gen(function* () {
    const landed = yield* Deferred.make<void>()
    const title = Query.define("qa/title", {
      success: Schema.String,
      fetch: (_, { respond }) =>
        Effect.gen(function* () {
          respond(new Headers({ "cache-control": "max-age=1, must-revalidate" }))
          yield* Deferred.succeed(landed, undefined)
          return "uno"
        }),
    })
    const slower = Query.define("qa/slow", {
      success: Schema.String,
      fetch: () => Deferred.await(landed).pipe(Effect.andThen(Effect.sleep(1200)), Effect.as("layout")),
    })
    const page = Route.define({ id: "page", query: () => Route.query(title, {}) })
    const layout = Route.define({ id: "layout", query: () => Route.query(slower, {}) })
    const app = WebRouter.define({
      router: routerOf([{ path: "/", layout, index: page }]),
      pages: {
        layout: { views: { ready: Page.template(layout, (_, ui) => ui.el("section", { "data-router-outlet": "" })) } },
        page: { views: { ready: Page.template(page, (p, ui) => ui.el("h1", {}, p.data)) } },
      },
    })
    const response = yield* served(
      ServerRouter.handler(app, { cache: memoryCache }),
      shell,
    )(request()).pipe(Effect.provide(headless))
    const entry = payload(payloadText(yield* Effect.promise(() => response.text()))).entries.find(
      (e) => e.query === title.definition.name,
    )
    expect(entry?.lifetime.usableFor).toBe(0)
  }),
)

it.live.each(["key", "tag", "dependency", "screen"] as const)(
  "a %s refresh releases an earlier SSR reservation",
  (target) =>
    Effect.gen(function* () {
      const source = { value: 1, reads: 0 }
      const familyTag = Query.tag("family")
      const stock = Query.define("qa/stock", { success: Schema.Number, fetch: () => Effect.succeed(1) })
      const stockKey = yield* stock.keyOfEffect({})
      const count = Query.define("qa/count", {
        success: Schema.Number,
        tags: () => [familyTag],
        fetch: () =>
          Effect.sync(() => {
            source.reads++
            return source.value
          }),
      })
      const key = yield* count.keyOfEffect({})
      const invalidates = {
        key: Option.some<ReadonlyArray<import("../../src/core/query/RouteQuery").Invalidated>>([
          Route.query(count, {}),
        ]),
        tag: Option.some<ReadonlyArray<import("../../src/core/query/RouteQuery").Invalidated>>([familyTag]),
        dependency: Option.some<ReadonlyArray<import("../../src/core/query/RouteQuery").Invalidated>>([
          Route.query(stock, {}),
        ]),
        screen: Option.none<ReadonlyArray<import("../../src/core/query/RouteQuery").Invalidated>>(),
      }[target]
      const page = Route.define({
        id: "page",
        load: () => Effect.succeed("p"),
        resources: () => ({ count: Route.query(count, {}), mirror: Route.query(count, {}) }),
        actions: ({ action }) => ({
          save: action({
            run: () =>
              Effect.sync(() => {
                source.value = 2
              }),
            ...Option.match(invalidates, {
              onNone: () => ({}),
              onSome: (keys) => ({ invalidates: () => keys }),
            }),
          }),
        }),
      })
      const queue = yield* Queue.unbounded<LateEntry, Cause.Done>()
      const render = "r",
        identity = "",
        query = count.definition.name
      const router = yield* Router.make({
        routes: Route.tree([{ path: "/", route: page }]),
        hydrate: { identity, render, entries: [], pending: [{ key, query }], late: Stream.fromQueue(queue) },
      })
      yield* router.firstScreen
      yield* router.act(page, "save", "/")
      yield* Queue.offer(queue, {
        identity,
        render,
        entry: {
          key,
          query,
          builtFrom: [stockKey],
          result: { _tag: "Success", value: 1 },
          lifetime: { freshFor: 2000, usableFor: null },
        },
      })
      yield* Effect.promise(() =>
        expect
          .poll(() => router.snapshot().screen, { timeout: 1000 })
          .toMatchObject({ resources: { count: { _tag: "Ready", value: 2 }, mirror: { _tag: "Ready", value: 2 } } }),
      )
      expect(source.reads).toBe(1)
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.mergeAll(testCache, headless, Navigation.layerMemory("https://app.test/"))),
    ),
)

it.live("the first document carries a resource that already ended", () =>
  Effect.gen(function* () {
    const ready = yield* Deferred.make<void>()
    const title = Query.define("qa/title-fast", { success: Schema.String, fetch: () => Effect.succeed("título") })
    const detail = Query.define("qa/detail", {
      success: Schema.String,
      staleTime: "1 minute",
      fetch: () => Deferred.succeed(ready, undefined).pipe(Effect.as("detalle")),
    })
    const slower = Query.define("qa/layout", {
      success: Schema.String,
      fetch: () => Deferred.await(ready).pipe(Effect.andThen(Effect.sleep(20)), Effect.as("layout")),
    })
    const page = Route.define({
      id: "page",
      query: () => Route.query(title, {}),
      resources: () => ({ detail: Route.query(detail, {}) }),
    })
    const layout = Route.define({ id: "layout", query: () => Route.query(slower, {}) })
    const app = WebRouter.define({
      router: routerOf([{ path: "/", layout, index: page }]),
      pages: {
        layout: { views: { ready: Page.template(layout, (_, ui) => ui.el("section", { "data-router-outlet": "" })) } },
        page: {
          views: {
            ready: Page.template(page, (p, ui) =>
              ui.el(
                "p",
                {},
                ui.stream(p.resources.detail, {
                  loading: () => "cargando",
                  ready: (value) => value,
                  error: () => "error",
                }),
              ),
            ),
          },
        },
      },
    })
    const response = yield* served(ServerRouter.handler(app, {}), shell)(request()).pipe(Effect.provide(headless))
    expect(payload(payloadText(yield* Effect.promise(() => response.text()))).pending).toEqual([])
  }),
)

it.effect("the cache and requestLayer share one acquisition per request", () =>
  Effect.gen(function* () {
    const acquisitions: number[] = []
    const common = Layer.effectDiscard(
      Effect.sync(() => {
        acquisitions.push(1)
      }),
    )
    const title = Query.define("qa/common", { success: Schema.String, fetch: () => Effect.succeed("ok") })
    const page = Route.define({ id: "page", query: () => Route.query(title, {}) })
    const app = WebRouter.define({
      router: routerOf([{ path: "/", route: page }]),
      pages: { page: { views: { ready: Page.template(page, (p, ui) => ui.el("p", {}, p.data)) } } },
    })
    const handle = served(
      ServerRouter.handler(app, {
        cache: Store.none.pipe(Layer.provide(common)),
        requestLayer: () => common,
      }),
      shell,
    )
    const response = yield* handle(request()).pipe(Effect.provide(headless))
    expect(response.status).toBe(200)
    expect(acquisitions).toHaveLength(1)
  }),
)

it("an endpoint keeps no-store over an explicit staleTime", async () => {
  class Count extends Query.Service<Count>()("qa/http", {
    success: Schema.Number,
    error: Schema.String,
    staleTime: "1 minute",
  }) {}
  const endpoint = Query.endpoint(Count, { path: "/count", onTransportError: () => "transport" })
  const impl = Count.toLayer((_, { respond }) =>
    Effect.sync(() => {
      respond(new Headers({ "cache-control": "no-store" }))
      return 42
    }),
  )
  const url = new URL("https://app.test/count")
  url.searchParams.set("args", "{}")
  const app = HttpRouter.toWebHandler(queryRoute(endpoint).pipe(HttpRouter.provideRequest(impl)), {
    disableLogger: true,
  })
  onTestFinished(app.dispose)
  const response = await app.handler(new Request(url))
  expect(response.status).toBe(200)
  expect({ control: response.headers.get("cache-control"), etag: response.headers.has("etag") }).toEqual({
    control: "private, no-store",
    etag: false,
  })
})
