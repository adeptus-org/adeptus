// @vitest-environment happy-dom
import { Context, Deferred, Effect, Layer, Option, Schema, Predicate } from "effect"
import { BrowserHost, Html, HtmlHydrate, HtmlServer } from "effect/ui/html"
import { expect, expectTypeOf, it, vi } from "vitest"
import { Query, Route } from "../../src"
import * as Navigation from "../../src/navigation"
import { rendererViews, rootAttributes, ViewRenderer } from "../../src/renderer"
import type { ViewTools } from "../../src/renderer"
import { renderer as templateRenderer } from "../../src/renderer/template"
import { ServerRouter } from "../../src/server"
import { Page, start, WebRouter } from "../../src/web"
import type { ReadyProps } from "../../src/web"
import { routerOf } from "../support/router"
import { DocumentShell, served } from "../support/served"
import { memoryCache, testCache } from "../support/defaults"
import * as Caches from "../../src/cache"
import { headless } from "../support/headless"

const template = '<!doctype html><html><body><main id="host"><!--router-view--></main><!--router-tail--></body></html>'
const url = "https://renderer.test/"

const Heading = Html.component({
  name: "RouteHeading",
  props: Schema.Struct({ title: Schema.String }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => h.h1(h.props.title),
})

it("installs Effect UI through a layer, hydrates its own HTML and updates the same component from the router store", async () => {
  const fetched = vi.fn(() => "First")
  const title = Query.define("view-renderer/title", {
    staleTime: "1 minute",
    success: Schema.String,
    fetch: () => Effect.sync(fetched),
  })
  const route = Route.define({ id: "detail", query: () => Route.query(title, {}) })
  const adopted = vi.fn()
  const disposed = vi.fn()

  const views = rendererViews<{ component: typeof Heading; props: { title: string } }>("effect-ui")
  const ready = views.view<ReadyProps<typeof route>>((page) => {
    expectTypeOf(page.data).toEqualTypeOf<string>()
    expectTypeOf(page).not.toHaveProperty("document")
    expectTypeOf(page).not.toHaveProperty("onUpdate")
    return { component: Heading, props: { title: page.data } }
  })
  const effectUi = Layer.succeed(ViewRenderer, {
    mount: (view, props, existing) =>
      Option.match(views.get(view, props), {
        // Views of other families are the router's own renderer's.
        onNone: () => templateRenderer.mount(view, props, existing),
        onSome: ({ component, props: componentProps }) => {
          const host = Option.getOrElse(existing, () => props.document.createElement("article"))
          const content = host.firstElementChild ?? host.appendChild(props.document.createElement("div"))
          const mounted = Option.match(Option.fromNullishOr(host.querySelector("script")?.textContent), {
            onNone: () => BrowserHost.mountEffect(component, componentProps, content, { head: false }),
            onSome: (state) =>
              HtmlHydrate.hydrateEffect(component, componentProps, content, JSON.parse(state), { head: false }),
          })
          Effect.runFork(
            Effect.gen(function* () {
              const root = yield* mounted
              yield* Effect.addFinalizer(() => Effect.sync(disposed))
              const tools: Partial<ReadyProps<typeof route>> = props
              const onUpdate = tools.onUpdate
              if (Predicate.isNotNullish(onUpdate)) {
                onUpdate((next) => {
                  const update = views.get(view, { ...props, ...next })
                  if (Option.isSome(update)) root.setProps(update.value.props)
                })
              }
              yield* root.adopted
              adopted()
              yield* Effect.never
            }).pipe(Effect.scoped),
            { signal: props.signal },
          )
          return host
        },
      }),
    render: (view, input, target) =>
      Option.match(views.get(view, input), {
        onNone: () => templateRenderer.render(view, input, target),
        onSome: (description) =>
          Effect.map(HtmlServer.renderToHtml(description.component, description.props), (page) => {
            const attrs = rootAttributes(target)
            return Option.some({
              html: `<article data-router-render="${attrs["data-router-render"]}" data-router-scope="${attrs["data-router-scope"]}"><div>${page.html}</div><script type="application/json">${HtmlServer.serializeState(page.state)}</script></article>`,
              regions: [],
            })
          }),
      }),
  })
  const app = WebRouter.define({ router: routerOf([{ path: "/", route }]), pages: { detail: { views: { ready } } } })
  const handle = served(ServerRouter.handler(app, { cache: memoryCache }), DocumentShell.layer(template))
  const [custom, standard] = await Promise.all([
    Effect.runPromise(Effect.provide(handle(new Request(url)).pipe(Effect.provide(effectUi)), headless)),
    Effect.runPromise(Effect.provide(handle(new Request(url)), headless)),
  ])
  const standardDoc = new DOMParser().parseFromString(await standard.text(), "text/html")
  expect(standardDoc.querySelector("#host")!.childElementCount).toBe(0)
  const customDoc = new DOMParser().parseFromString(await custom.text(), "text/html")
  document.body.innerHTML = customDoc.body.innerHTML
  const heading = document.querySelector("#host h1")
  expect(heading?.textContent).toBe("First")
  expect(fetched).toHaveBeenCalledTimes(2)

  const running = await start(app, {
    root: "#host",
    hydrate: true,
    cache: Caches.memory,
    navigation: Navigation.layerMemory(url),
    provide: effectUi,
  })
  try {
    await expect.poll(() => adopted.mock.calls.length).toBe(1)
    expect(document.querySelector("#host h1")).toBe(heading)
    const key = route.cacheKey({ params: {}, url: new URL(url) })
    await Effect.runPromise(running.router.store.update(key, () => "Second"))
    await expect.poll(() => heading?.textContent).toBe("Second")
    expect(document.querySelector("#host h1")).toBe(heading)
    expect(fetched).toHaveBeenCalledTimes(2)
  } finally {
    await running.dispose()
    document.body.replaceChildren()
  }
  await expect.poll(() => disposed.mock.calls.length).toBe(1)
})

it("ships late query data when the selected SSR renderer supplies HTML without streamed regions", async () => {
  const release = Effect.runSync(Deferred.make<void>())
  const summary = Query.define("view-renderer/summary", {
    success: Schema.String,
    fetch: () => Effect.succeed("market"),
  })
  const trades = Query.define("view-renderer/trades", {
    success: Schema.Array(Schema.Int),
    fetch: () => Effect.as(Deferred.await(release), [17]),
  })
  const route = Route.define({
    id: "market",
    query: () => Route.query(summary, {}),
    resources: () => ({ trades: Route.query(trades, {}) }),
  })
  const ready: Page.View<typeof route> = (page) => page.document.createElement("h1")
  const app = WebRouter.define({ router: routerOf([{ path: "/", route }]), pages: { market: { views: { ready } } } })
  const render = Layer.succeed(ViewRenderer, {
    ...templateRenderer,
    render: () => Effect.succeedSome({ html: "<h1>Market summary</h1>", regions: [] }),
  })
  const response = await Effect.runPromise(
    Effect.provide(
      served(
        ServerRouter.handler(app, { cache: testCache }),
        DocumentShell.layer(template),
      )(new Request(url)).pipe(Effect.provide(render)),
      headless,
    ),
  )
  const reader = response.body!.getReader()
  const decode = new TextDecoder()
  try {
    const first = decode.decode((await reader.read()).value)
    expect(first).toContain("<h1>Market summary</h1>")
    expect(first).not.toContain(".patch=function")
    await Effect.runPromise(Deferred.succeed(release, undefined))
    let tail = ""
    for (let part = await reader.read(); !part.done; part = await reader.read()) tail += decode.decode(part.value)
    expect(tail).not.toContain("<template data-router-patch")
    const entry = new DOMParser().parseFromString(first + tail, "text/html").querySelector("[data-router-late]")
    expect(JSON.parse(entry!.textContent!)).toMatchObject({
      entry: { query: "view-renderer/trades", result: { value: [17] } },
    })
  } finally {
    await Effect.runPromise(Deferred.succeed(release, undefined))
    await reader.cancel()
  }
})

it("each renderer family recognizes only its own views, even when two renderers use the same name", () => {
  const numeric = rendererViews<number>("chart")
  const textual = rendererViews<string>("chart")
  type Input = ViewTools & { readonly data: number }
  const view = numeric.view<Input>((page) => page.data + 1)
  const props = { data: 41, url: new URL(url), href: () => "/", services: Context.empty() }
  expect(numeric.get(view, props)).toEqual(Option.some(42))
  expect(textual.get(view, props)).toEqual(Option.none())
})

export function rendererNeedsTheViewsOwnProps() {
  const family = rendererViews<number>("chart")
  type Input = ViewTools & { readonly data: number }
  const view = family.view<Input>((page) => page.data)
  // @ts-expect-error This view requires numeric data, the URL, and the link builder.
  family.get(view, {})
  // @ts-expect-error Supplying fields of another route cannot manufacture the expected props.
  family.get(view, { data: "other", url: new URL(url), href: () => "/" })
}
