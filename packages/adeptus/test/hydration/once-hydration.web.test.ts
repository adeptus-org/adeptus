// @vitest-environment happy-dom
// One-shot hydration: a no-store first screen the server drew is adopted as it is,
// its data read once from the payload, and the next visit asks the network again.
import { Effect, Layer, Option, Schema } from "effect"
import { afterEach, describe, expect, it } from "vitest"
import { Query, Route, Session } from "../../src"
import * as Navigation from "../../src/navigation"
import { ServerRouter } from "../../src/server"
import { Page, WebRouter, start } from "../../src/web"
import { routerOf } from "../support/router"
import { DocumentShell, served } from "../support/served"
import { testCache } from "../support/defaults"
import * as Caches from "../../src/cache"
import { headless } from "../support/headless"

const fetched = { server: [] as Array<string>, client: [] as Array<string> }
let side: "server" | "client" = "server"
let cacheControl = "private, no-store"
let loadingDrawn = 0

const productQ = Query.define("once/dom/product", {
  args: { slug: Schema.String },
  success: Schema.Struct({ slug: Schema.String, name: Schema.String, at: Schema.Number }),
  freshness: "http",
  fetch: ({ slug }, ctx) =>
    Effect.gen(function* () {
      yield* Effect.sleep("5 millis")
      fetched[side].push(slug)
      ctx.respond(new Headers({ "cache-control": cacheControl }))
      return { slug, name: `Product ${slug}`, at: fetched[side].length }
    }),
})
const product = Route.define({
  id: "product",
  params: Schema.Struct({ slug: Schema.String }),
  query: ({ params }) => Route.query(productQ, params),
})
const app = WebRouter.define({
  router: routerOf([{ path: "/p/:slug", route: product }]),
  pages: {
    product: {
      views: {
        loading: (p) => {
          loadingDrawn++
          const node = p.document.createElement("p")
          node.className = "loading"
          node.textContent = "Loading…"
          return node
        },
        ready: Page.template(product, (p, { el }) =>
          el("article", {}, el("h1", {}, p.data.name), el("input", { name: "note" })),
        ),
      },
    },
  },
})

const template = '<!doctype html><html><body><div id="host"><!--router-view--></div><!--router-tail--></body></html>'
const handle = served(ServerRouter.handler(app, { cache: testCache }), DocumentShell.layer(template))

/** The server's document for an address, written into the test's own document. */
const serve = async (href: string) => {
  side = "server"
  const response = await Effect.runPromise(Effect.provide(handle(new Request(href)), headless))
  const parsed = new DOMParser().parseFromString(await response.text(), "text/html")
  document.body.innerHTML = parsed.body.innerHTML
  side = "client"
  return document.getElementById("host")!
}

const mount = (href: string, session?: Layer.Layer<Session.SessionIdentity>) =>
  start(app, {
    root: "#host",
    hydrate: true,
    cache: Caches.memory,
    navigation: Navigation.layerMemory(href),
    ...Option.match(Option.fromUndefinedOr(session), { onNone: () => ({}), onSome: (session) => ({ session }) }),
  })

const settle = () => new Promise((resolve) => setTimeout(resolve, 60))

afterEach(() => {
  fetched.server.length = 0
  fetched.client.length = 0
  cacheControl = "private, no-store"
  loadingDrawn = 0
  document.body.replaceChildren()
})

describe("one-shot hydration in the document", () => {
  it("adopts the server's no-store screen: the same nodes, what was typed, and no read in the browser", async () => {
    const host = await serve("https://app.test/p/a")
    const heading = host.querySelector("h1")!
    const input = host.querySelector("input")!
    input.value = "typed before hydration"
    expect(fetched.server).toEqual(["a"])
    const mounted = await mount("https://app.test/p/a")
    await settle()
    expect(fetched.client).toEqual([])
    expect(host.querySelector("h1")).toBe(heading)
    expect((host.querySelector("input") as HTMLInputElement).value).toBe("typed before hydration")
    expect(loadingDrawn).toBe(0)
    expect(mounted.snapshot().screen._tag).toBe("Ready")
    await mounted.dispose()
  })

  it("A to B and back to A by link: the browser asks for B, then for A again", async () => {
    await serve("https://app.test/p/a")
    const mounted = await mount("https://app.test/p/a")
    await settle()
    await mounted.navigate("/p/b")
    await mounted.navigate("/p/a")
    await settle()
    expect(fetched.server).toEqual(["a"])
    expect(fetched.client).toEqual(["b", "a"])
    expect(document.querySelector("h1")?.textContent).toBe("Product a")
    await mounted.dispose()
  })

  it("a second router mounted over the same document and address asks for its own answer", async () => {
    await serve("https://app.test/p/a")
    const first = await mount("https://app.test/p/a")
    await settle()
    await first.dispose()
    expect(fetched.client).toEqual([])
    document.getElementById("host") ??
      document.body.append(Object.assign(document.createElement("div"), { id: "host" }))
    const second = await mount("https://app.test/p/a")
    await settle()
    expect(fetched.client).toEqual(["a"])
    expect(second.snapshot().screen._tag).toBe("Ready")
    await second.dispose()
  })

  it("another document of the same address adopts its own render", async () => {
    for (const _ of [1, 2]) {
      await serve("https://app.test/p/a")
      const mounted = await mount("https://app.test/p/a")
      await settle()
      await mounted.dispose()
    }
    expect(fetched.server).toEqual(["a", "a"])
    expect(fetched.client).toEqual([])
  })

  it("a document for another session, or another search, is not taken", async () => {
    await serve("https://app.test/p/a")
    const other = Session.fixed("bob")
    const bob = await mount("https://app.test/p/a", other)
    await settle()
    expect(fetched.client).toEqual(["a"])
    await bob.dispose()

    fetched.client.length = 0
    await serve("https://app.test/p/a")
    const searched = await mount("https://app.test/p/a?x=1")
    await settle()
    expect(fetched.client).toEqual(["a"])
    await searched.dispose()
  })

  it("a cacheable first screen keeps its entry protocol", async () => {
    cacheControl = "private, max-age=60"
    const host = await serve("https://app.test/p/a")
    const heading = host.querySelector("h1")
    const mounted = await mount("https://app.test/p/a")
    await settle()
    expect(fetched.client).toEqual([])
    expect(host.querySelector("h1")).toBe(heading)
    await mounted.dispose()
  })
})
