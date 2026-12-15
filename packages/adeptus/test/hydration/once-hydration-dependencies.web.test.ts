// @vitest-environment happy-dom
import { Effect, Schema } from "effect"
import { expect, it } from "vitest"
import { Query, Route } from "../../src"
import * as Navigation from "../../src/navigation"
import { ServerRouter } from "../../src/server"
import { ServerPayload } from "../../src/internal"
import { Page, WebRouter, start } from "../../src/web"
import { routerOf } from "../support/router"
import { DocumentShell, served } from "../support/served"
import { dependenciesOf } from "../support/inspect"
import { memoryCache } from "../support/defaults"
import * as Caches from "../../src/cache"
import { headless } from "../support/headless"

const shell = DocumentShell.layer(
  '<html><body><main id="view"><!--router-view--></main><!--router-tail--></body></html>',
)
const href = "https://fixture.test/"

for (const exposure of ["private", "layout", "resource"] as const) {
  const disclosed = exposure !== "private"
  it(`follows a one-shot query's ${exposure === "private" ? "private input" : "key already disclosed by the " + exposure} only while its page is visible`, async () => {
    const selected = { id: "input-known-only-to-the-fetcher" }
    const sibling = { id: "another-item" }
    let projections = 0
    let childLoads = 0
    const source = Query.define("once/projection/input", {
      args: { id: Schema.String },
      success: Schema.Struct({ price: Schema.Number, note: Schema.String }),
      staleTime: "1 hour",
      fetch: () =>
        Effect.sync(() => {
          childLoads++
          return { price: 10, note: "server-only input value" }
        }),
    })
    const price = Query.define("once/projection/price", {
      success: Schema.Number,
      staleTime: "1 hour",
      fetch: () => Effect.map(Effect.orDie(source.get(selected)), (data) => data.price),
    })
    const projected = Query.define("once/projection/result", {
      success: Schema.Number,
      freshness: "http",
      fetch: (_, { respond }) =>
        Effect.gen(function* () {
          projections++
          respond(new Headers({ "cache-control": "no-store" }))
          return exposure === "private"
            ? yield* Effect.orDie(price.get({}))
            : (yield* Effect.orDie(source.get(selected))).price
        }),
    })
    const page = Route.define({
      id: "product",
      query: () => Route.query(projected, {}),
      ...(exposure === "resource" ? { resources: () => ({ information: Route.query(source, selected) }) } : {}),
    })
    const neutral = Query.define("once/projection/layout", {
      args: { id: Schema.String },
      success: source.success,
      staleTime: "1 hour",
      fetch: () => Effect.succeed({ price: 0, note: "Layout" }),
    })
    const layout = Route.define({
      id: "layout",
      query: () =>
        Route.query(
          exposure === "layout" ? source : neutral,
          exposure === "layout" ? selected : { id: "public-layout" },
        ),
    })
    const away = Route.define({ id: "away", load: () => Effect.succeed("Away") })
    const site = WebRouter.define({
      router: routerOf([
        { path: "/", layout, index: page },
        { path: "/away", route: away },
      ]),
      pages: {
        layout: { views: { ready: Page.template(layout, (_, ui) => ui.el("section", { "data-router-outlet": "" })) } },
        product: { views: { ready: Page.template(page, (props, ui) => ui.el("h1", {}, props.data)) } },
        away: { views: { ready: Page.template(away, (props, ui) => ui.el("p", {}, props.data)) } },
      },
    })
    const handle = served(ServerRouter.handler(site, { cache: memoryCache }), shell)
    const response = await Effect.runPromise(Effect.provide(handle(new Request(href)), headless))
    const html = await response.text()
    document.body.innerHTML = new DOMParser().parseFromString(html, "text/html").body.innerHTML
    const payload = Schema.decodeUnknownSync(Schema.fromJsonString(ServerPayload))(
      document.querySelector("#router-state")?.textContent,
    )
    const selectedKey = await Effect.runPromise(source.keyOfEffect(selected))
    const siblingKey = await Effect.runPromise(source.keyOfEffect(sibling))
    const parentKey = await Effect.runPromise(projected.keyOfEffect({}))
    expect(payload.initialData?.[0]?.observes).toEqual(
      disclosed ? { keys: [selectedKey] } : { queries: [price.definition.name, source.definition.name] },
    )
    if (!disclosed) {
      expect(html).not.toContain(selected.id)
      expect(html).not.toContain("server-only input value")
    }
    expect(projections).toBe(1)
    const original = document.querySelector("h1")
    const mounted = await start(site, {
      root: "#view",
      hydrate: true,
      cache: Caches.memory,
      navigation: Navigation.layerMemory(href),
    })
    try {
      expect(document.querySelector("h1")).toBe(original)
      expect(original?.textContent).toBe("10")
      expect(projections).toBe(1)
      const store = mounted.router.store
      const version = () => Effect.runPromise(store.version(parentKey))
      const write = (key: string, price: number) =>
        Effect.runPromise(
          store.adopt(key, { price, note: "client" }, { lifetime: { freshFor: 60_000, usableFor: null } }),
        )
      expect(childLoads).toBe(1)
      const initial = await version()
      await write(siblingKey, 100)
      if (disclosed) {
        expect(await version()).toBe(initial)
        expect(projections).toBe(1)
      } else {
        // Only the definition crossed the wire. Its first change resolves the exact
        // inputs locally, even when it was another item of the same query.
        const localPrice = await Effect.runPromise(price.keyOfEffect({}))
        await expect.poll(() => Effect.runPromise(dependenciesOf(store, parentKey))).toEqual([localPrice])
        expect(await Effect.runPromise(dependenciesOf(store, localPrice))).toEqual([selectedKey])
      }
      const beforeWrite = childLoads
      await write(selectedKey, 11)
      await expect.poll(() => document.querySelector("h1")?.textContent).toBe("11")
      expect(document.querySelector("h1")).toBe(original)
      expect(childLoads).toBe(beforeWrite)
      const exact = await version()
      await write(siblingKey, 101)
      expect(await version()).toBe(exact)
      await mounted.navigate("/away")
      const left = await version()
      const calls = projections
      await write(selectedKey, 12)
      expect(await version()).toBe(left)
      expect(projections).toBe(calls)
      expect(await Effect.runPromise(dependenciesOf(store, parentKey))).toEqual([])
    } finally {
      await mounted.dispose()
      document.body.replaceChildren()
    }
  })
}
