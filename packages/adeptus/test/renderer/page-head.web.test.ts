// @vitest-environment happy-dom
// C4: Page.head composes <title>, <html ...> attributes, <meta>, and <link> from
// outermost layout to innermost page on both SSR and client, including reactive `follows`.
import { Context, Effect, Exit, Layer, Schema, Scope, SubscriptionRef } from "effect"
import { expect, it } from "@effect/vitest"
import { Query, Route } from "../../src"
import * as Navigation from "../../src/navigation"
import * as Caches from "../../src/cache"
import { ServerRouter } from "../../src/server"
import { RouterInspector, type RouterPainter } from "../../src/core/inspector/Inspector"
import { ownDocumentHead } from "../../src/dom/outlet/HeadOwnership"
import { Page, start, WebRouter } from "../../src/web"
import { testCache } from "../support/defaults"
import { headless } from "../support/headless"
import { routerOf, routerIn, wholeRouter } from "../support/router"
import { DocumentShell, served } from "../support/served"

class Theme extends Context.Service<
  Theme,
  {
    readonly current: SubscriptionRef.SubscriptionRef<"light" | "dark">
    readonly set: (next: "light" | "dark") => Effect.Effect<void>
  }
>()("test/page-head/Theme") {
  static readonly layer = (initial: "light" | "dark" = "light") =>
    Layer.effect(
      Theme,
      Effect.map(SubscriptionRef.make<"light" | "dark">(initial), (current) => ({
        current,
        set: (next) => SubscriptionRef.set(current, next),
      })),
    )
}

const built = <A, E>(layer: Layer.Layer<A, E>) =>
  Effect.gen(function* () {
    const scope = yield* Scope.make()
    const context = yield* Layer.buildWithScope(layer, scope)
    return { context, close: Scope.close(scope, Exit.void) }
  })

const shellQ = Query.define("test/page-head/shell", { success: Schema.Null, fetch: () => Effect.succeed(null) })
const productQ = Query.define("test/page-head/product", {
  args: Schema.Struct({ slug: Schema.String }),
  success: Schema.Struct({ name: Schema.String, summary: Schema.String }),
  error: Schema.String,
  fetch: ({ slug }) =>
    slug === "gone"
      ? Effect.fail("Discontinued")
      : Effect.succeed({
          name: slug === "xss" ? `<script>alert(1)</script>` : `Item ${slug}`,
          summary: `Summary for ${slug}`,
        }),
})

const shop = Route.define({
  id: "shop",
  query: () => Route.query(shellQ, {}),
  provides: Theme.layer("dark"),
})
const home = Route.define({
  id: "home",
  query: () => Route.query(shellQ, {}),
})
const product = Route.define({
  id: "product",
  params: Schema.Struct({ slug: Schema.String }),
  query: ({ params }) => Route.query(productQ, params),
  onLoadError: "destination",
})

const site = WebRouter.define({
  router: routerOf([
    {
      path: "/",
      layout: shop,
      index: home,
      children: [{ path: "p/:slug", route: product }],
    },
  ]),
  pages: {
    shop: {
      views: {
        ready: Page.template(shop, (_page, ui) => ui.el("div", {}, ui.el("main", { "data-router-outlet": "" }))),
      },
      head: Page.head(
        shop,
        { uses: { theme: Theme }, follows: ({ theme }) => ({ current: theme.current }) },
        (_page, _services, { current }) => ({
          title: "Supply",
          htmlAttributes: { "data-theme": current },
          meta: [
            { name: "description", content: "Default store description" },
            { name: "application-name", content: "Supply" },
          ],
          links: [{ rel: "canonical", href: "https://app.test/" }],
        }),
      ),
    },
    home: {
      views: { ready: Page.template(home, (_page, ui) => ui.el("h1", {}, "Home")) },
    },
    product: {
      views: { ready: Page.template(product, (page, ui) => ui.el("h1", {}, page.data.name)) },
      head: Page.head(product, (page) =>
        page._tag === "Failed"
          ? { title: "Product unavailable" }
          : {
              title: `${page.data.name} — Supply`,
              htmlAttributes: { "data-page": "product" },
              meta: [{ name: "description", content: page.data.summary }],
              links: [{ rel: "canonical", href: `https://app.test/p/${page.params.slug}` }],
            },
      ),
    },
  },
})

it.effect("composes layout and page head into SSR HTML with escaping and deduplication", () =>
  Effect.gen(function* () {
    const handle = served(
      ServerRouter.handler(site, { cache: testCache }),
      DocumentShell.layer(
        `<!doctype html><html lang="en"><head><title>Fallback</title></head><body><main><!--router-view--></main><!--router-tail--></body></html>`,
      ),
    )
    const html = yield* Effect.provide(
      Effect.flatMap(handle(new Request("https://app.test/p/lamp")), (response) =>
        Effect.promise(() => response.text()),
      ),
      headless,
    )

    // Layout + page htmlAttributes merged onto existing <html lang="en">
    expect(html).toContain(`<html lang="en" data-theme="dark" data-page="product">`)
    // Page title replaced the shell's fallback <title>
    expect(html).toContain(`<title>Item lamp — Supply</title>`)
    expect(html).not.toContain(`<title>Fallback</title>`)
    const doc = new DOMParser().parseFromString(html, "text/html")
    const render = doc.querySelector("[data-router-render]")?.getAttribute("data-router-render")
    expect(render).toBeTruthy()
    // Page description overrides layout description; layout's application-name is kept
    expect(html).toContain(`<meta name="description" content="Summary for lamp" data-router-head="${render}">`)
    expect(html).not.toContain(`Default store description`)
    expect(html).toContain(`<meta name="application-name" content="Supply" data-router-head="${render}">`)
    // Canonical link overridden by page
    expect(html).toContain(`<link rel="canonical" href="https://app.test/p/lamp" data-router-head="${render}">`)
    expect(html).not.toContain(`href="https://app.test/"`)

    // HTML escaping in title
    const xssHtml = yield* Effect.provide(
      Effect.flatMap(handle(new Request("https://app.test/p/xss")), (response) =>
        Effect.promise(() => response.text()),
      ),
      headless,
    )
    expect(xssHtml).toContain(`<title>&lt;script&gt;alert(1)&lt;/script&gt; — Supply</title>`)
  }),
)

it.live("updates title, meta, htmlAttributes on navigation and reacts to followed services", () =>
  Effect.gen(function* () {
    document.documentElement.setAttribute("lang", "en")
    document.title = "Shell Title"
    const root = document.createElement("main")
    document.body.append(root)

    const mounted = yield* built(
      Layer.provide(
        WebRouter.layer(site, { root }).pipe(
          Layer.provide(
            WebRouter.platform({ cache: Caches.memory, navigation: Navigation.layerMemory("https://app.test/") }),
          ),
        ),
        headless,
      ),
    )
    const router = yield* wholeRouter(site.router).pipe(Effect.provide(mounted.context))

    // Home inherits layout head
    yield* Effect.promise(() => expect.poll(() => document.title).toBe("Supply"))
    expect(document.documentElement.getAttribute("lang")).toBe("en")
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark")
    expect(document.documentElement.hasAttribute("data-page")).toBe(false)
    expect(document.head.querySelector(`meta[name="description"]`)?.getAttribute("content")).toBe(
      "Default store description",
    )

    // Navigate to product: page overrides title/meta and adds data-page
    yield* router.navigate("/p/lamp")
    yield* Effect.promise(() => expect.poll(() => document.title).toBe("Item lamp — Supply"))
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark")
    expect(document.documentElement.getAttribute("data-page")).toBe("product")
    expect(document.head.querySelector(`meta[name="description"]`)?.getAttribute("content")).toBe("Summary for lamp")
    expect(document.head.querySelector(`link[rel="canonical"]`)?.getAttribute("href")).toBe("https://app.test/p/lamp")

    // Mutate Theme service: layout head follows Theme.current and updates <html> reactively
    const screen = router.snapshot().screen
    if (screen._tag !== "Ready") throw new Error("expected ready screen")
    const shopLayout = screen.layouts[0]!
    const theme = Context.getUnsafe(
      router.servicesOf(shopLayout).pipe((o) => {
        if (o._tag === "None") throw new Error("expected shop services")
        return o.value
      }),
      Theme,
    )
    yield* theme.set("light")
    yield* Effect.promise(() => expect.poll(() => document.documentElement.getAttribute("data-theme")).toBe("light"))

    yield* router.navigate("/p/gone")
    expect(document.title).toBe("Product unavailable")
    expect(document.documentElement.hasAttribute("data-page")).toBe(false)
    expect(document.head.querySelector(`meta[name="description"]`)?.getAttribute("content")).toBe(
      "Default store description",
    )
    yield* theme.set("dark")
    yield* Effect.promise(() => expect.poll(() => document.documentElement.getAttribute("data-theme")).toBe("dark"))
    expect(document.title).toBe("Product unavailable")

    yield* router.navigate("/")
    yield* Effect.promise(() => expect.poll(() => document.title).toBe("Supply"))
    expect(document.documentElement.hasAttribute("data-page")).toBe(false)
    expect(document.documentElement.getAttribute("lang")).toBe("en")
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark")

    yield* mounted.close
    // Unmounting restores router-owned htmlAttributes and clears data-router-head tags
    expect(document.documentElement.hasAttribute("data-theme")).toBe(false)
    expect(document.documentElement.getAttribute("lang")).toBe("en")
    expect(document.head.querySelectorAll("[data-router-head]").length).toBe(0)
    root.remove()
  }),
)

it.effect.each([true, false])(
  "shares a document by mount order and releases only the closing outlet (first closes first: %s)",
  (firstCloses) =>
    Effect.gen(function* () {
      document.title = "Shell"
      document.documentElement.setAttribute("data-page", "original")
      const mount = (path: string) =>
        built(
          WebRouter.layer(site, { root: document.createElement("main") }).pipe(
            Layer.provide(
              WebRouter.platform({
                cache: Caches.memory,
                navigation: Navigation.layerMemory("https://app.test" + path),
              }),
            ),
            Layer.provide(headless),
          ),
        )
      const first = yield* mount("/p/a")
      const a = routerIn(first.context, site.router)
      yield* a.firstScreen
      const second = yield* mount("/p/b")
      const b = routerIn(second.context, site.router)
      yield* Effect.gen(function* () {
        yield* b.firstScreen
        const secondMeta = document.head.querySelector('meta[content="Summary for b"]')
        expect(secondMeta).toBeTruthy()
        yield* a.navigate("/")
        expect(document.title).toBe("Item b — Supply")
        expect(document.documentElement.getAttribute("data-page")).toBe("product")
        expect(document.head.querySelector('meta[content="Summary for b"]')).toBe(secondMeta)
        expect(document.head.querySelectorAll("link[data-router-head]")).toHaveLength(2)
        yield* firstCloses ? first.close : second.close
        expect(document.title).toBe(firstCloses ? "Item b — Supply" : "Supply")
        expect(document.documentElement.getAttribute("data-page")).toBe(firstCloses ? "product" : "original")
        expect(document.head.querySelector("link[data-router-head]")?.getAttribute("href")).toBe(
          firstCloses ? "https://app.test/p/b" : "https://app.test/",
        )
        expect(document.head.querySelectorAll("link[data-router-head]")).toHaveLength(1)
      }).pipe(Effect.ensuring(Effect.andThen(first.close, second.close)))
      expect(document.title).toBe("Shell")
      expect(document.documentElement.getAttribute("data-page")).toBe("original")
      document.documentElement.removeAttribute("data-page")
      expect(document.head.querySelectorAll("[data-router-head]")).toHaveLength(0)
    }),
)

it("puts a new tag in the page with all its attributes, so a preload never stands there without its href", () => {
  const head = ownDocumentHead(document)
  const seen = new MutationObserver(() => {})
  seen.observe(document.head, { attributes: true, childList: true, subtree: true })
  const preload = { rel: "preload", as: "font", href: "/font.woff2" }
  const changes = () => seen.takeRecords().map((record) => record.type)
  head.apply({ links: [preload] })
  expect(changes()).toEqual(["childList"])
  // Another kind of tag takes its place, and it comes after.
  head.apply({ meta: [{ name: "description", content: "Fonts" }], links: [preload] })
  expect(changes()).not.toContain("attributes")
  expect(document.head.querySelector("link[rel=preload]")?.getAttribute("href")).toBe("/font.woff2")
  seen.disconnect()
  head.clear()
})

it("adopts server-owned tags once without claiming another mount's live tags", () => {
  const server = document.createElement("meta")
  server.setAttribute("data-router-head", "first")
  server.name = "SSR"
  const unrelated = document.createElement("meta")
  unrelated.setAttribute("data-router-head", "second")
  document.head.append(server, unrelated)
  const other = ownDocumentHead(document)
  other.apply({ meta: [{ name: "another" }] })
  const mount = ownDocumentHead(document, "first")
  mount.apply({ meta: [{ name: "adopted" }] })
  expect(document.head.querySelector('meta[name="adopted"]')).toBe(server)
  mount.clear()
  expect(server.isConnected).toBe(false)
  expect(unrelated.isConnected).toBe(true)
  unrelated.remove()
  expect(document.head.querySelector('meta[name="another"]')).toBeTruthy()
  other.clear()
})

it.effect("time travel neither evaluates a head nor owns any of the live document's metadata", () =>
  Effect.gen(function* () {
    const root = document.createElement("main")
    document.body.append(root)
    let calls = 0
    const app = WebRouter.define({
      router: routerOf([{ path: "/", route: home }]),
      pages: {
        home: {
          views: { ready: Page.template(home, (_, ui) => ui.el("div", {}, "Ready")) },
          head: Page.head(home, () => ({ title: String(++calls), meta: [{ name: "live" }] })),
        },
      },
    })
    const painters: Array<RouterPainter> = []
    const inspector = Layer.succeed(RouterInspector, {
      enabled: true,
      attach: () => Effect.void,
      attachPainter: (painter) =>
        Effect.sync(() => {
          painters.push(painter)
        }),
    })
    const mounted = yield* built(
      WebRouter.layer(app, { root }).pipe(
        Layer.provide(
          WebRouter.platform({ cache: Caches.memory, navigation: Navigation.layerMemory("https://app.test/") }),
        ),
        Layer.provide(Layer.merge(headless, inspector)),
      ),
    )
    yield* Effect.gen(function* () {
      yield* routerIn(mounted.context, app.router).firstScreen
      const live = document.head.querySelector('meta[name="live"]')
      const count = calls
      yield* Effect.scoped(
        Effect.andThen(
          painters[0]!.paint(Number.MAX_SAFE_INTEGER),
          Effect.sync(() => {
            expect(document.querySelector("[data-adeptus-past]")?.textContent).toBe("Ready")
            expect(document.head.querySelectorAll('meta[name="live"]')).toHaveLength(1)
          }),
        ),
      )
      expect(calls).toBe(count)
      expect(document.head.querySelector('meta[name="live"]')).toBe(live)
      expect(document.title).toBe(String(count))
    }).pipe(
      Effect.ensuring(
        Effect.andThen(
          mounted.close,
          Effect.sync(() => root.remove()),
        ),
      ),
    )
  }),
)

it("hydrates the server's head nodes in place and releases them on unmount", async () => {
  const url = "https://app.test/p/lamp"
  const handle = served(
    ServerRouter.handler(site, { cache: testCache }),
    DocumentShell.layer(
      '<html><head><title>Shell</title></head><body><main id="host"><!--router-view--></main><!--router-tail--></body></html>',
    ),
  )
  const response = await Effect.runPromise(Effect.provide(handle(new Request(url)), headless))
  const page = new DOMParser().parseFromString(await response.text(), "text/html")
  document.head.innerHTML = page.head.innerHTML
  document.body.innerHTML = page.body.innerHTML
  const before = document.head.querySelector('link[rel="canonical"]')
  expect(before).toBeTruthy()
  const running = await start(site, { root: "#host", hydrate: true, navigation: Navigation.layerMemory(url) })
  try {
    await running.firstScreen()
    expect(document.head.querySelectorAll('link[rel="canonical"]')).toHaveLength(1)
    expect(document.head.querySelector('link[rel="canonical"]')).toBe(before)
    await running.navigate("/")
    expect(before?.getAttribute("href")).toBe("https://app.test/")
  } finally {
    await running.dispose()
    document.body.replaceChildren()
  }
  expect(before?.isConnected).toBe(false)
})
