// @vitest-environment happy-dom
// A head says structured data (JSON-LD) beside its title and tags: the server writes
// each object in a `<script type="application/ld+json">` that no text can close, and
// the browser keeps those scripts the screen's as it navigates.
import { Effect, Schema } from "effect"
import { afterEach, expect, it } from "@effect/vitest"
import { Query, Route } from "../../src"
import * as Navigation from "../../src/navigation"
import { ServerRouter } from "../../src/server"
import { mergeHeads, renderHeadTags } from "../../src/screen/page/Head"
import { Page, start, WebRouter } from "../../src/web"
import { testCache } from "../support/defaults"
import { headless } from "../support/headless"
import { routerOf } from "../support/router"
import { DocumentShell, served } from "../support/served"

const itemQ = Query.define("test/json-ld/item", {
  args: Schema.Struct({ slug: Schema.String }),
  success: Schema.String,
  fetch: ({ slug }) => Effect.succeed(slug === "evil" ? "</script><script>alert(1)</script>" : `Item ${slug}`),
})
const shellQ = Query.define("test/json-ld/shell", { success: Schema.String, fetch: () => Effect.succeed("Home") })
const shop = Route.define({ id: "shop", query: () => Route.query(shellQ, {}) })
const home = Route.define({ id: "home", query: () => Route.query(shellQ, {}) })
const item = Route.define({
  id: "item",
  params: Schema.Struct({ slug: Schema.String }),
  query: ({ params }) => Route.query(itemQ, params),
})

const organization = { "@context": "https://schema.org", "@type": "Organization", name: "Supply" }
const site = WebRouter.define({
  router: routerOf([{ path: "/", layout: shop, index: home, children: [{ path: "p/:slug", route: item }] }]),
  pages: {
    shop: {
      views: {
        ready: Page.template(shop, (_page, ui) => ui.el("div", {}, ui.el("main", { "data-router-outlet": "" }))),
      },
      head: Page.head(shop, () => ({ title: "Supply", jsonLd: [organization] })),
    },
    home: { views: { ready: Page.template(home, (page, ui) => ui.el("h1", {}, page.data)) } },
    item: {
      views: { ready: Page.template(item, (page, ui) => ui.el("h1", {}, page.data)) },
      head: Page.head(item, (page) =>
        page._tag === "Failed"
          ? {}
          : {
              title: page.data,
              jsonLd: [{ "@context": "https://schema.org", "@type": "Product", name: page.data }],
            },
      ),
    },
  },
})

const handle = served(
  ServerRouter.handler(site, { cache: testCache }),
  DocumentShell.layer(
    '<html><head><title>Shell</title></head><body><main id="host"><!--router-view--></main><!--router-tail--></body></html>',
  ),
)
const htmlAt = (url: string) =>
  Effect.provide(
    Effect.flatMap(handle(new Request(url)), (response) => Effect.promise(() => response.text())),
    headless,
  )

const structured = (root: ParentNode) =>
  Array.from(
    root.querySelectorAll('script[type="application/ld+json"]'),
    (script) => JSON.parse(script.textContent ?? "") as unknown,
  )

afterEach(() => {
  document.head.replaceChildren()
  document.body.replaceChildren()
})

it("keeps every layout's and the page's structured data, in order", () => {
  const merged = mergeHeads([{ jsonLd: [organization] }, { title: "x" }, { jsonLd: [{ "@type": "Product" }] }])
  expect(merged.jsonLd).toEqual([organization, { "@type": "Product" }])
  expect(renderHeadTags({ jsonLd: [{ name: "</script>" }] }, "r1")).toBe(
    '<script type="application/ld+json" data-router-head="r1">{"name":"\\u003c/script>"}</script>',
  )
})

it.effect("writes the screen's structured data on the server, where no text can close its script", () =>
  Effect.gen(function* () {
    const raw = yield* htmlAt("https://app.test/p/lamp")
    const page = new DOMParser().parseFromString(raw, "text/html")
    expect(structured(page.head)).toEqual([
      organization,
      { "@context": "https://schema.org", "@type": "Product", name: "Item lamp" },
    ])

    const evil = yield* htmlAt("https://app.test/p/evil")
    expect(evil).not.toContain("</script><script>alert(1)")
    const parsed = new DOMParser().parseFromString(evil, "text/html")
    expect(structured(parsed.head).at(-1)).toEqual({
      "@context": "https://schema.org",
      "@type": "Product",
      name: "</script><script>alert(1)</script>",
    })
  }),
)

it("adopts the server's scripts and keeps them the screen's as the browser navigates", async () => {
  const url = "https://app.test/p/lamp"
  const page = new DOMParser().parseFromString(await Effect.runPromise(htmlAt(url)), "text/html")
  document.head.innerHTML = page.head.innerHTML
  document.body.innerHTML = page.body.innerHTML
  const adopted = document.head.querySelector('script[type="application/ld+json"]')
  const running = await start(site, { root: "#host", hydrate: true, navigation: Navigation.layerMemory(url) })
  try {
    await running.firstScreen()
    expect(structured(document.head)).toHaveLength(2)
    expect(document.head.querySelector('script[type="application/ld+json"]')).toBe(adopted)
    await running.navigate("/p/desk")
    await expect
      .poll(() => structured(document.head).at(-1))
      .toEqual({ "@context": "https://schema.org", "@type": "Product", name: "Item desk" })
    await running.navigate("/")
    await expect.poll(() => structured(document.head)).toEqual([organization])
  } finally {
    await running.dispose()
  }
  expect(structured(document.head)).toEqual([])
})
