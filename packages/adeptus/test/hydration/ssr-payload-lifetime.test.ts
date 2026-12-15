import { Duration, Effect, Layer, Schema } from "effect"
import { TestClock } from "effect/testing"
import { expect, it } from "@effect/vitest"
import { Query, Route } from "../../src"
import { Store } from "../../src/advanced"
import { Lifetime } from "../../src/core/cache/CacheContract"
import { ViewRenderer } from "../../src/renderer"
import { renderer } from "../../src/renderer/template"
import { ServerRouter } from "../../src/server"
import { InitialDatum, ServerPayload } from "../../src/internal"
import { Page, WebRouter } from "../../src/web"
import { memoryCache } from "../support/defaults"
import { payloadText } from "../support/html"
import { routerOf } from "../support/router"
import { DocumentShell, served } from "../support/served"
import { headless } from "../support/headless"

const shell = DocumentShell.layer("<html><body><main><!--router-view--></main><!--router-tail--></body></html>")
const decode = Schema.decodeUnknownSync(Schema.fromJsonString(ServerPayload))
const request = () => new Request("https://app.test/")

it("accepts a lifetime only with an explicit storable first-screen answer", () => {
  const raw = { key: "product", query: "product", value: 12, observes: { keys: ["price"] } }
  const lifetime = { freshFor: 0, usableFor: null }
  const accepts = Schema.is(InitialDatum)
  expect(accepts(raw)).toBe(true)
  expect(accepts({ ...raw, storable: true, lifetime, becameStale: true })).toBe(true)
  expect(accepts({ ...raw, storable: true })).toBe(false)
  expect(accepts({ ...raw, lifetime })).toBe(false)
  expect(accepts({ ...raw, becameStale: true })).toBe(false)
  expect(accepts({ ...raw, storable: false, lifetime })).toBe(false)
})

it.effect.each([
  ["none", Store.none],
  ["memory", memoryCache],
] as const)("charges time spent drawing the document to its TTL (%s)", ([, cache]) =>
  Effect.gen(function* () {
    const q = Query.define("document/value", {
      success: Schema.Number,
      fetch: (_, { respond }) =>
        Effect.sync(() => {
          respond(new Headers({ "cache-control": "max-age=1, must-revalidate" }))
          return 42
        }),
    })
    const page = Route.define({ id: "page", query: () => Route.query(q, {}) })
    const app = WebRouter.define({
      router: routerOf([{ path: "/", route: page }]),
      pages: {
        page: { views: { ready: Page.template(page, (p, ui) => ui.el("p", {}, String(p.data))) } },
      },
    })
    const slow = Layer.succeed(ViewRenderer, {
      ...renderer,
      render: (...args) => TestClock.adjust(1500).pipe(Effect.andThen(renderer.render(...args))),
    })
    const response = yield* served(
      ServerRouter.handler(app, { cache }),
      shell,
    )(request()).pipe(Effect.provide(Layer.merge(headless, slow)))
    const state = decode(payloadText(yield* Effect.promise(() => response.text())))
    const sent = [...state.entries, ...(state.initialData ?? [])]
    expect(sent.map(({ lifetime }) => lifetime)).toEqual([{ freshFor: 0, usableFor: 0 }])
  }),
)

it.effect.each(["max-age=0, must-revalidate", "no-store"])(
  "honors each reader's policy when equal scalars are shipped once (%s)",
  (policy) =>
    Effect.gen(function* () {
      const headers = ["max-age=60, must-revalidate", policy]
      const q = Query.define("document/shared", {
        success: Schema.Number,
        fetch: (_, { respond }) =>
          Effect.sync(() => {
            respond(new Headers({ "cache-control": headers.shift() ?? policy }))
            return 42
          }),
      })
      const layout = Route.define({ id: "layout", query: () => Route.query(q, {}) })
      const page = Route.define({ id: "page", query: () => Route.query(q, {}) })
      const app = WebRouter.define({
        router: routerOf([{ path: "/", layout, index: page }]),
        pages: {
          layout: { views: { ready: Page.template(layout, (_, ui) => ui.el("main", { "data-router-outlet": "" })) } },
          page: { views: { ready: Page.template(page, (p, ui) => ui.el("p", {}, String(p.data))) } },
        },
      })
      const response = yield* served(ServerRouter.handler(app, {}), shell)(request()).pipe(Effect.provide(headless))
      const { entries, initialData } = decode(payloadText(yield* Effect.promise(() => response.text())))
      expect(headers).toHaveLength(0)
      if (policy === "no-store") {
        expect(entries).toEqual([])
        expect(initialData).toHaveLength(1)
        expect(initialData?.[0]?.storable).toBeUndefined()
      } else {
        expect(initialData).toBeUndefined()
        expect(entries.map((entry) => entry.lifetime)).toEqual([{ freshFor: 0, usableFor: 0 }])
      }
    }),
)

it.effect("round-trips infinite freshness (and load-free layouts) through JSON without rejecting SSR hydration", () =>
  Effect.gen(function* () {
    const layout = Route.define({ id: "layout" })
    const q = Query.define("document/forever", {
      success: Schema.String,
      staleTime: Duration.infinity,
      fetch: () => Effect.succeed("evergreen"),
    })
    const page = Route.define({ id: "page", query: () => Route.query(q, {}) })
    const app = WebRouter.define({
      router: routerOf([{ path: "/", layout, index: page }]),
      pages: {
        layout: { views: { ready: Page.template(layout, (_, ui) => ui.el("main", { "data-router-outlet": "" })) } },
        page: { views: { ready: Page.template(page, (p, ui) => ui.el("p", {}, p.data)) } },
      },
    })
    const response = yield* served(
      ServerRouter.handler(app, { cache: memoryCache }),
      shell,
    )(request()).pipe(Effect.provide(headless))
    const raw = payloadText(yield* Effect.promise(() => response.text()))
    const state = decode(raw)
    expect(state.screen).toBe("Ready")
    expect(state.entries.map((entry) => entry.lifetime)).toEqual([
      { freshFor: Number.POSITIVE_INFINITY, usableFor: null },
      { freshFor: Number.POSITIVE_INFINITY, usableFor: null },
    ])
  }),
)

it("rejects non-finite NaN lifetimes at encode time instead of shipping corrupt JSON", () => {
  const encodeLifetime = Schema.encodeSync(Lifetime)
  expect(() => encodeLifetime({ freshFor: Number.NaN, usableFor: null })).toThrow()
})
