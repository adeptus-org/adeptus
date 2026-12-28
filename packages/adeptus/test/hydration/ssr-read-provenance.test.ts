import { Deferred, Effect, Layer, Option, Schema, SchemaGetter } from "effect"
import { expect, it } from "@effect/vitest"
import { Query, Route } from "../../src"
import { tagOf } from "../../src/core/query/Key"
import { Store } from "../../src/advanced"
import { LateEntry, ServerPayload } from "../../src/core/ServerPayload"
import { ViewRenderer } from "../../src/renderer"
import { renderer } from "../../src/renderer/template"
import { ServerRouter } from "../../src/server"
import { Page, WebRouter } from "../../src/web"
import { parseHTML } from "../support/html"
import { routerOf } from "../support/router"
import { DocumentShell, served } from "../support/served"
import { dependenciesOf } from "../support/inspect"
import { memoryCache } from "../support/defaults"
import { headless } from "../support/headless"

const href = "https://fixture.test/"
const shell = DocumentShell.layer("<html><body><main><!--router-view--></main><!--router-tail--></body></html>")
const decodePayload = Schema.decodeUnknownSync(Schema.fromJsonString(ServerPayload))
const decodeLate = Schema.decodeUnknownSync(Schema.fromJsonString(LateEntry))
const gate = () => Effect.runSync(Deferred.make<void>())
const open = (latch: Deferred.Deferred<void>) => Effect.runPromise(Deferred.succeed(latch, undefined))

/** Capture the store of this request so the fixture can replace a committed revision. */
const requestStore = () => {
  const capture = Effect.runSync(Deferred.make<Store.StoreShape>())
  return {
    layer: () => Layer.effectDiscard(Effect.flatMap(Store.Store, (store) => Deferred.succeed(capture, store))),
    get: Deferred.await(capture),
  }
}

it("does not give a late read the dependencies and reuse window of a later revision with the same scalar", async () => {
  const read = gate(),
    rendering = gate(),
    release = gate()
  const original = Query.define("provenance/original", { success: Schema.String, fetch: () => Effect.succeed("same") })
  const title = Query.define("provenance/title", { success: Schema.String, fetch: () => Effect.succeed("Title") })
  const detail = Query.define("provenance/detail", {
    success: Schema.String,
    staleTime: "10 seconds",
    fetch: () => Effect.andThen(Deferred.await(read), Effect.orDie(original.get({}))),
  })
  const key = await Effect.runPromise(detail.keyOfEffect({}))
  const route = Route.define({
    id: "item",
    query: () => Route.query(title, {}),
    resources: () => ({ detail: Route.query(detail, {}) }),
  })
  const app = WebRouter.define({
    router: routerOf([{ path: "/", route }]),
    pages: {
      item: {
        views: {
          ready: Page.template(route, (p, ui) =>
            ui.el(
              "section",
              {},
              ui.stream(p.resources.detail, {
                loading: () => "pending",
                ready: (value) => value,
                error: () => "failed",
              }),
            ),
          ),
        },
      },
    },
  })
  const delayed = Layer.succeed(ViewRenderer, {
    ...renderer,
    render: (...args) =>
      Effect.andThen(
        Deferred.succeed(rendering, undefined),
        Effect.andThen(Deferred.await(release), renderer.render(...args)),
      ),
  })
  const request = requestStore()
  const handle = served(ServerRouter.handler(app, { cache: memoryCache, requestLayer: request.layer }), shell)
  const response = Effect.runPromise(handle(new Request(href)).pipe(Effect.provide(Layer.merge(headless, delayed))))
  await Effect.runPromise(Deferred.await(rendering))
  await open(read)
  try {
    const store = await Effect.runPromise(request.get)
    await expect.poll(() => Effect.runPromise(dependenciesOf(store, key))).toEqual([original.keyOf({})])
    await Effect.runPromise(
      store.adopt(key, "same", {
        lifetime: { freshFor: 120_000, usableFor: 180_000 },
        builtFrom: ["replacement-input"],
      }),
    )
  } finally {
    await open(release)
  }
  const { document } = parseHTML(await (await response).text())
  expect(decodePayload(document.querySelector("#router-state")?.textContent).pending).toEqual([
    { key, query: "provenance/detail" },
  ])
  const late = decodeLate(document.querySelector("script[data-router-late]")?.textContent).entry
  expect(late.result).toEqual({ _tag: "Success", value: "same" })
  // Its own reuse window and dependencies, as its read told them: never the later revision's.
  expect(late.lifetime).toEqual({ freshFor: 0, usableFor: null })
  expect(late.builtFrom ?? []).toEqual([tagOf(original.definition.name)])
})

it("ships the data that decided a ready branch when another level's encoder lets a replacement commit", async () => {
  const encoding = gate(),
    release = gate()
  let rendering = false
  const layoutSchema = Schema.String.pipe(
    Schema.decodeTo(Schema.String, {
      decode: SchemaGetter.transform((value) => value),
      encode: SchemaGetter.transformEffect((value) =>
        rendering
          ? Effect.as(Effect.andThen(Deferred.succeed(encoding, undefined), Deferred.await(release)), value)
          : Effect.succeed(value),
      ),
    }),
  )
  const rootQuery = Query.define("provenance/layout", { success: layoutSchema, fetch: () => Effect.succeed("Layout") })
  const pageQuery = Query.define("provenance/page", { success: Schema.String, fetch: () => Effect.succeed("first") })
  const key = await Effect.runPromise(pageQuery.keyOfEffect({}))
  const layout = Route.define({ id: "layout", query: () => Route.query(rootQuery, {}) })
  const page = Route.define({ id: "page", query: () => Route.query(pageQuery, {}) })
  const app = WebRouter.define({
    router: routerOf([{ path: "/", layout, index: page }]),
    pages: {
      layout: { views: { ready: Page.template(layout, (_, ui) => ui.el("section", { "data-router-outlet": "" })) } },
      page: { views: { ready: Page.template(page, (p, ui) => ui.el("h1", {}, p.data)) } },
    },
  })
  const request = requestStore()
  const handle = served(
    ServerRouter.handler(app, {
      cache: memoryCache,
      requestLayer: request.layer,
      status: () => {
        rendering = true
        return Option.none()
      },
    }),
    shell,
  )
  const response = Effect.runPromise(Effect.provide(handle(new Request(href)), headless))
  await Effect.runPromise(Deferred.await(encoding))
  try {
    const store = await Effect.runPromise(request.get)
    await Effect.runPromise(
      store.adopt(key, "second", {
        lifetime: { freshFor: 120_000, usableFor: 180_000 },
        builtFrom: ["replacement-input"],
      }),
    )
  } finally {
    await open(release)
  }
  const { document } = parseHTML(await (await response).text())
  expect(document.querySelector("h1")?.textContent).toBe("first")
  const payload = decodePayload(document.querySelector("#router-state")?.textContent)
  expect(payload.entries.find((entry) => entry.key === key)).toEqual({
    key,
    query: "provenance/page",
    result: { _tag: "Success", value: "first" },
    // The reuse window of the read that decided it: never the replacement's.
    lifetime: { freshFor: 0, usableFor: null },
  })
})

it.effect("reads a one-shot answer once for a layout and its page, and ships it once", () =>
  Effect.gen(function* () {
    let calls = 0
    const shared = Query.define("provenance/one-shot", {
      success: Schema.Number,
      freshness: "http",
      fetch: (_, { respond }) =>
        Effect.sync(() => {
          calls++
          respond(new Headers({ "cache-control": "no-store" }))
          return 42
        }),
    })
    const layout = Route.define({ id: "layout", query: () => Route.query(shared, {}) })
    const page = Route.define({ id: "page", query: () => Route.query(shared, {}) })
    const app = WebRouter.define({
      router: routerOf([{ path: "/", layout, index: page }]),
      pages: {
        layout: { views: { ready: Page.template(layout, (_, ui) => ui.el("main", { "data-router-outlet": "" })) } },
        page: { views: { ready: Page.template(page, (p, ui) => ui.el("h1", {}, p.data)) } },
      },
    })
    const response = yield* Effect.provide(
      served(ServerRouter.handler(app, { cache: memoryCache }), shell)(new Request(href)),
      headless,
    )
    const { document } = parseHTML(yield* Effect.promise(() => response.text()))
    const payload = decodePayload(document.querySelector("#router-state")?.textContent)
    expect(calls).toBe(1)
    expect(document.querySelector("h1")?.textContent).toBe("42")
    expect(payload.initialData).toMatchObject([{ query: "provenance/one-shot", value: 42 }])
  }),
)

it("ships the inputs of the accepted one-shot retry when the child changes mid-read", async () => {
  let attempts = 0
  const received = gate(),
    release = gate()
  const original = Query.define("provenance/original-source", {
    success: Schema.Number,
    fetch: () => Effect.succeed(7),
  })
  const child = Query.define("provenance/child", {
    args: { id: Schema.String },
    success: Schema.Number,
    staleTime: "1 hour",
    fetch: () => Effect.orDie(original.get({})),
  })
  const hidden = { id: "private-child-argument" }
  const parent = Query.define("provenance/once-parent", {
    success: Schema.Number,
    freshness: "http",
    fetch: (_, { respond }) =>
      Effect.gen(function* () {
        attempts++
        respond(new Headers({ "cache-control": "no-store" }))
        const value = yield* Effect.orDie(child.get(hidden))
        yield* Deferred.succeed(received, undefined)
        yield* Deferred.await(release)
        return value
      }),
  })
  const page = Route.define({ id: "page", query: () => Route.query(parent, {}) })
  const app = WebRouter.define({
    router: routerOf([{ path: "/", route: page }]),
    pages: { page: { views: { ready: Page.template(page, (p, ui) => ui.el("h1", {}, p.data)) } } },
  })
  const request = requestStore()
  const handle = served(ServerRouter.handler(app, { cache: memoryCache, requestLayer: request.layer }), shell)
  const response = Effect.runPromise(Effect.provide(handle(new Request(href)), headless))
  await Effect.runPromise(Deferred.await(received))
  try {
    const store = await Effect.runPromise(request.get)
    const key = await Effect.runPromise(child.keyOfEffect(hidden))
    await Effect.runPromise(
      store.adopt(key, 7, {
        lifetime: { freshFor: 60_000, usableFor: null },
        builtFrom: ['query:replacement:{"id":"replacement-only-input"}'],
      }),
    )
  } finally {
    await open(release)
  }
  const html = await (await response).text()
  const { document } = parseHTML(html)
  const payload = decodePayload(document.querySelector("#router-state")?.textContent)
  expect(attempts).toBe(2)
  expect(payload.initialData?.[0]?.observes).toEqual({ queries: [child.definition.name, "replacement"] })
  expect(html).not.toContain(hidden.id)
  expect(html).not.toContain("replacement-only-input")
})
