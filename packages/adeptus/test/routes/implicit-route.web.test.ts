// @vitest-environment happy-dom
import { Effect, Option, Schema } from "effect"
import { expect, expectTypeOf, it } from "@effect/vitest"
import { InvalidTree, Route } from "../../src"
import * as Navigation from "../../src/navigation"
import { rootsOf } from "../../src/core/route/Route"
import { ServerRouter } from "../../src/server"
import { Page, WebRouter, start } from "../../src/web"
import { headless } from "../support/headless"
import { routerOf } from "../support/router"
import { DocumentShell, served } from "../support/served"

const params = Schema.Struct({ slug: Schema.String })
const href = "https://test.local/trails/calima"
const url = new URL(href)

it.effect("derives page, index and layout identities from each mount, independently of concrete params", () =>
  Effect.gen(function* () {
    const layout = Route.define({ params, load: () => Effect.succeed(1) })
    const index = Route.define({ params, load: ({ params }) => Effect.succeed(params.slug) })
    const map = Route.define({ params })
    const tree = Route.tree([{ path: "/trails/:slug", layout, index, children: [{ path: "map", route: map }] }])
    const archive = Route.tree([{ path: "/archive/:slug", route: index }])
    expect(tree.href(map, { slug: "calima" })).toBe("/trails/calima/map")
    expect(tree.href(index, { slug: "calima" })).toBe("/trails/calima")
    expect(Option.getOrThrow(archive.mountedOf(index)).id).toBe("/archive/:slug")
    expect(Option.getOrThrow(tree.mountedOf(index)).id).toBe("/trails/:slug")
    expect(tree.mounted[0].id).toBe("layout:/trails/:slug")
    const matched = yield* tree.match(new URL("/trails/another/map", url))
    if (matched._tag !== "Matched") throw new Error("Expected a match")
    expectTypeOf(matched.routeId).toEqualTypeOf<"layout:/trails/:slug" | "/trails/:slug" | "/trails/:slug/map">()
    expect(matched.routeId).toBe("/trails/:slug/map")
    expect(matched.route).toBe(map)
    const [parent] = rootsOf(tree)
    const key = (address: URL) => parent.keyOf({ slug: "calima" }, address, {})
    expect(key(url)).toBe(key(new URL(href + "/map?zoom=2")))
    expect(key(url)).not.toBe(parent.children[0].keyOf({ slug: "calima" }, url, {}))
  }),
)

it("keeps explicit names and rejects mounting the same unnamed descriptor twice", () => {
  const home = Route.define({})
  const other = Route.define({ id: "about" })
  const tree = Route.tree([
    { path: "/", route: home },
    { path: "/about", route: other },
  ])
  expect(tree.mounted.map(({ id }) => id)).toEqual(["/", "about"])
  expect(() =>
    Route.tree([
      { path: "/", route: home },
      { path: "/other", route: home },
    ]),
  ).toThrow(InvalidTree)
})

it("hydrates independent server and client trees even when declarations are reordered", async () => {
  let loads = 0
  const site = (server: boolean) => {
    const home = Route.define({})
    const layout = Route.define({ params })
    const trail = Route.define({
      params,
      ssr: true,
      load: {
        success: Schema.String,
        run: ({ params }) =>
          Effect.sync(() => {
            loads++
            return params.slug
          }),
      },
    })
    const root = { path: "/", route: home } as const
    const detail = { path: "/trails/:slug", layout, index: trail } as const
    return WebRouter.define({
      router: routerOf(server ? [root, detail] : [detail, root]),
      pages: {
        "/": { views: { ready: Page.template(home, (_, ui) => ui.el("p", {}, "List")) } },
        "layout:/trails/:slug": {
          views: { ready: Page.template(layout, (_, ui) => ui.el("section", { "data-router-outlet": "" })) },
        },
        "/trails/:slug": { views: { ready: Page.template(trail, (page, ui) => ui.el("h1", {}, page.data)) } },
      },
    })
  }
  const shell = DocumentShell.layer(
    '<html><body><main id="view"><!--router-view--></main><!--router-tail--></body></html>',
  )
  const handle = served(ServerRouter.handler(site(true), {}), shell)
  const response = await Effect.runPromise(Effect.provide(handle(new Request(href)), headless))
  document.body.innerHTML = new DOMParser().parseFromString(await response.text(), "text/html").body.innerHTML
  const original = document.querySelector("section h1")
  expect(original?.textContent).toBe("calima")
  const running = await start(site(false), { root: "#view", hydrate: true, navigation: Navigation.layerMemory(href) })
  try {
    expect(document.querySelector("h1")).toBe(original)
    expect(loads).toBe(1)
  } finally {
    await running.dispose()
    document.body.replaceChildren()
  }
})
