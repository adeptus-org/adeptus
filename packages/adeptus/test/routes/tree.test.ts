// @vitest-environment happy-dom
// The app's tree: each route at the path the app gives it, checked once, and one map
// for matching and for linking, on the client and on a server.
import { Context, Effect, Exit, Layer, Option, Schema, Scope } from "effect"
import { parseHTML } from "../support/html"
import { expect, it } from "@effect/vitest"
import { InvalidTree, Query, Route, Router } from "../../src"
import type { AnyRoute, TreeEntry } from "../../src"
import * as Navigation from "../../src/navigation"
import { matchChain, rootsOf } from "../../src/core/route/Route"
import { ServerRouter } from "../../src/server"
import { WebRouter } from "../../src/web"
import type { Definition, Page } from "../../src/web"
import { routerOf } from "../support/router"
import { DocumentShell, served } from "../support/served"
import { layerMemory, testCache } from "../support/defaults"
import * as Caches from "../../src/cache"
import { headless } from "../support/headless"

const params = Schema.Struct({ id: Schema.String })
const catalog = Route.define({ id: "catalog", load: () => Effect.succeed("catalog") })
const landing = Route.define({ id: "landing", load: () => Effect.succeed("landing") })
const projectLayout = Route.define({
  id: "project-layout",
  params,
  load: { key: ({ params }) => `project:${params.id}`, run: ({ params }) => Effect.succeed(params.id) },
})
const project = Route.define({ id: "project", params, load: ({ params }) => Effect.succeed(`project ${params.id}`) })
const projectEdit = Route.define({
  id: "project-edit",
  params,
  load: ({ params }) => Effect.succeed(`edit ${params.id}`),
})
const projectNew = Route.define({ id: "project-new", load: () => Effect.succeed("new") })
const bySlug = Route.define({ id: "by-slug", params: Schema.Struct({ slug: Schema.String }), load: () => Effect.void })

const projects: TreeEntry = {
  path: "/projects/:id",
  layout: projectLayout,
  index: project,
  children: [{ path: "edit", route: projectEdit }],
}

/** What a tree that cannot be made throws, or null. */
const refusal = (entries: ReadonlyArray<TreeEntry>) => {
  try {
    Route.tree(entries)
    return null
  } catch (error) {
    return error
  }
}

it("refuses two pages that claim the same path, naming both, in either order", () => {
  for (const entries of [
    [
      { path: "/", route: catalog },
      { path: "/", route: landing },
    ],
    [
      { path: "/", route: landing },
      { path: "/", route: catalog },
    ],
  ]) {
    const error = refusal(entries)
    expect(error).toBeInstanceOf(InvalidTree)
    expect(error).toMatchObject({ collisions: [{ paths: ["/", "/"] }] })
    expect((error as InvalidTree).collisions[0]!.routeIds).toEqual(expect.arrayContaining(["catalog", "landing"]))
    expect((error as InvalidTree).message).toContain("catalog")
    expect((error as InvalidTree).message).toContain("landing")
  }
})

it("refuses two pages whose params are named apart but claim the same URLs", () => {
  const error = refusal([
    { path: "/projects/:id", route: project },
    { path: "/projects/:slug", route: bySlug },
  ])
  expect(error).toMatchObject({
    _tag: "InvalidTree",
    collisions: [{ routeIds: ["project", "by-slug"], paths: ["/projects/:id", "/projects/:slug"] }],
  })
})

it("checks each parameter name when the path comes from a widened entry", () => {
  const joined = Route.define({
    id: "joined",
    params: Schema.Struct({ "id/slug": Schema.String }),
    load: () => Effect.void,
  })
  expect(refusal([{ path: "/:id/:slug", route: joined }])).toMatchObject({
    _tag: "InvalidTree",
    params: [{ routeId: "joined", pathParams: ["id", "slug"], routeParams: ["id/slug"] }],
  })
})

it("compares whole paths: a layout's child and a page at the top with the same URLs", () => {
  const error = refusal([projects, { path: "/projects/:id/edit", route: landingAt }])
  expect(error).toMatchObject({
    _tag: "InvalidTree",
    collisions: [{ routeIds: ["project-edit", "landing-at"], paths: ["/projects/:id/edit", "/projects/:id/edit"] }],
  })
})

it("rejects two spellings of the same static URL", () => {
  expect(
    refusal([
      { path: "/café", route: catalog },
      { path: "/caf%C3%A9", route: landing },
    ]),
  ).toMatchObject({
    _tag: "InvalidTree",
    collisions: [{ routeIds: ["catalog", "landing"] }],
  })
})

it.effect("encodes literal segments once while keeping the original route and parameter names", () =>
  Effect.gen(function* () {
    const page = Route.define({ params: Schema.Struct({ país: Schema.String }) })
    const tree = Route.tree([
      { path: "/café", layout: catalog, children: [{ path: "tea room/%23/:país", route: page }] },
    ])
    const href = tree.href(page, { país: "Perú" })
    expect(href).toBe("/caf%C3%A9/tea%20room/%23/Per%C3%BA")
    expect(yield* tree.match(new URL(href, "https://app.test"))).toMatchObject({
      _tag: "Matched",
      routeId: "/café/tea room/%23/:país",
      params: { país: "Perú" },
    })
  }),
)
const landingAt = Route.define({ id: "landing-at", params, load: () => Effect.void })

it.effect("lets a layout and its index share their path: one selection, the layout around its index", () =>
  Effect.gen(function* () {
    const tree = Route.tree([projects])
    const chain = Option.getOrThrow(yield* matchChain(rootsOf(tree), new URL("https://app.test/projects/7")))
    expect(chain.layouts.map((layout) => layout.route.id)).toEqual(["project-layout"])
    expect(chain.page.route.id).toBe("project")
  }),
)

it.effect("lets a static segment and a param share a place: the static one wins its URL", () =>
  Effect.gen(function* () {
    const tree = Route.tree([
      { path: "/projects/:id", route: project },
      { path: "/projects/new", route: projectNew },
    ])
    const at = (path: string) =>
      Effect.map(
        matchChain(rootsOf(tree), new URL(path, "https://app.test")),
        (found) => Option.getOrThrow(found).page.route.id,
      )
    expect(yield* at("/projects/new")).toBe("project-new")
    expect(yield* at("/projects/7")).toBe("project")
  }),
)

it("refuses a path whose params are not its route's, also of entries the types could not see", () => {
  const error = refusal([{ path: "/projects/:slug", route: project }])
  expect(error).toMatchObject({
    _tag: "InvalidTree",
    params: [{ routeId: "project", path: "/projects/:slug", pathParams: ["slug"], routeParams: ["id"] }],
  })
})

it.effect("links a page under its layout, and the link leads back to that page under that layout", () =>
  Effect.gen(function* () {
    const tree = Route.tree([{ path: "/", route: catalog }, projects])
    const href = tree.href(projectEdit, { id: "7" })
    expect(href).toBe("/projects/7/edit")
    expect(tree.href(catalog)).toBe("/")
    const chain = Option.getOrThrow(yield* matchChain(rootsOf(tree), new URL(href, "https://app.test")))
    expect(chain.layouts.map((layout) => layout.route.id)).toEqual(["project-layout"])
    expect(chain.page.route.id).toBe("project-edit")
  }),
)

it.effect("keeps the layout, and its key, while its pages change", () =>
  Effect.gen(function* () {
    let layoutLoads = 0
    const counted = Route.define({
      id: "counted",
      params,
      load: { key: ({ params }) => `counted:${params.id}`, run: () => Effect.sync(() => ++layoutLoads) },
    })
    const tree = Route.tree([
      { path: "/projects/:id", layout: counted, index: project, children: [{ path: "edit", route: projectEdit }] },
    ])
    const memory = yield* Navigation.makeMemory("https://app.test/projects/7")
    const router = yield* Router.make({ routes: tree }).pipe(
      Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)),
    )
    yield* router.firstScreen
    yield* router.navigate(tree.href(projectEdit, { id: "7" }))
    const screen = router.snapshot().screen
    expect(screen.routeId).toBe("project-edit")
    expect(screen._tag === "Ready" && screen.layouts.map((layout) => [layout.routeId, layout.key])).toEqual([
      ["counted", "counted:7"],
    ])
    expect(layoutLoads).toBe(1)
  }).pipe(Effect.provide(Layer.merge(layerMemory, headless))),
)

class Title extends Query.Service<Title>()("tree/Title", { args: { id: Schema.String }, success: Schema.String }) {
  static readonly layer = this.toLayer(({ id }) => Effect.succeed(`title ${id}`))
}
const titled = Route.define({ id: "titled", params, query: ({ params }) => Route.query(Title, { id: params.id }) })
const titledIndex = Route.define({
  id: "titled-index",
  params,
  query: ({ params }) => Route.query(Title, { id: params.id }),
})
const titledEdit = Route.define({
  id: "titled-edit",
  params,
  query: ({ params }) => Route.query(Title, { id: params.id }),
})

/** The pages of the apps below: the index draws a link to the editor, as its app mounts it. */
const linkingPages = {
  titled: {
    views: {
      ready: (props: Page.Props<typeof titled, "ready">) => {
        const outlet = props.document.createElement("div")
        outlet.dataset.routerOutlet = ""
        return outlet
      },
    },
  },
  "titled-index": {
    views: {
      ready: (props: Page.Props<typeof titledIndex, "ready">) => {
        const link = props.document.createElement("a")
        link.href = props.href(titledEdit, { id: props.params.id })
        link.textContent = props.data
        return link
      },
    },
  },
  "titled-edit": {
    views: { ready: (props: Page.Props<typeof titledEdit, "ready">) => props.document.createTextNode(props.data) },
  },
}
const appA = WebRouter.define({
  router: routerOf([
    { path: "/projects/:id", layout: titled, index: titledIndex, children: [{ path: "edit", route: titledEdit }] },
  ]),
  pages: linkingPages,
})
const appB = WebRouter.define({
  router: routerOf([
    { path: "/archive/:id", layout: titled, index: titledIndex, children: [{ path: "edit", route: titledEdit }] },
  ]),
  pages: linkingPages,
})

/** An app mounted in a document of its own, over a history at `url`. */
const mounted = <Routes extends AnyRoute, Reads, Layouts extends AnyRoute, Self>(
  app: Definition<Routes, Title, Reads, never, Layouts, Self>,
  url: string,
  host: HTMLElement,
  scope: Scope.Scope,
) =>
  Layer.buildWithScope(
    WebRouter.layer(app, { root: host }).pipe(
      Layer.provide(Title.layer),
      Layer.provide(WebRouter.platform({ cache: Caches.memory, navigation: Navigation.layerMemory(url) })),
    ),
    scope,
  )

it.effect("links one route at the path each app gives it, and reads each router only by its own app", () =>
  Effect.provide(
    Effect.gen(function* () {
      expect(appA.href(titledEdit, { id: "7" })).toBe("/projects/7/edit")
      expect(appB.href(titledEdit, { id: "7" })).toBe("/archive/7/edit")
      const scope = yield* Scope.make()
      const context = yield* mounted(appA, "https://app.test/projects/7", document.createElement("main"), scope)
      const own = yield* Effect.exit(Effect.provide(appA.router, context))
      expect(Exit.isSuccess(own)).toBe(true)
      // Each app has a router of its own: the other's is not in this mount.
      expect(Option.isNone(Context.getOption(context, appB.router))).toBe(true)
      yield* Scope.close(scope, Exit.void)
    }),
    headless,
  ),
)

it.live("draws the same links on a server and in the browser, from the same app", () =>
  Effect.provide(
    Effect.gen(function* () {
      const handle = served(
        ServerRouter.handler(appB, { cache: testCache }),
        DocumentShell.layerDom({
          template: `<!doctype html><html><body><main id="view"></main></body></html>`,
          parse: parseHTML,
        }),
      )
      const response = yield* handle(new Request("https://app.test/archive/7")).pipe(Effect.provide(Title.layer))
      const server = parseHTML(yield* Effect.promise(() => response.text()))
        .document.querySelector("#view a")
        ?.getAttribute("href")

      const host = document.createElement("main")
      const scope = yield* Scope.make()
      yield* mounted(appB, "https://app.test/archive/7", host, scope)
      yield* Effect.promise(() => expect.poll(() => host.querySelector("a")).not.toBeNull())
      expect(server).toBe("/archive/7/edit")
      expect(host.querySelector("a")?.getAttribute("href")).toBe(server)
      yield* Scope.close(scope, Exit.void)
    }),
    headless,
  ),
)

it.live(
  "redirects to a route where the router's tree mounts it, typed by the route, on the client and on a server",
  () =>
    Effect.gen(function* () {
      const login = Route.define({
        id: "login",
        search: Schema.Struct({ next: Schema.optional(Schema.String) }),
        load: () => Effect.succeed("login"),
      })
      const guarded = Route.define({
        id: "guarded",
        params,
        guard: ({ url }) => Route.redirect(login, { search: { next: url.pathname } }),
        load: () => Effect.succeed("guarded"),
      })
      // @ts-expect-error `login`'s query has no `back`.
      Route.redirect(login, { search: { back: "/" } })
      // @ts-expect-error `guarded` needs its params.
      Route.redirect(guarded)
      const tree = Route.tree([
        { path: "/entrar", route: login },
        { path: "/privado/:id", route: guarded },
      ])
      const memory = yield* Navigation.makeMemory("https://app.test/entrar")
      const router = yield* Router.make({ routes: tree }).pipe(
        Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)),
      )
      yield* router.firstScreen
      yield* Effect.exit(router.navigate(tree.href(guarded, { id: "7" })))
      yield* Effect.promise(() => expect.poll(() => memory.entries().at(-1)).toBe("/entrar?next=%2Fprivado%2F7"))
      expect(router.snapshot().screen.routeId).toBe("login")

      const app = WebRouter.define({
        router: routerOf([
          { path: "/entrar", route: login },
          { path: "/privado/:id", route: guarded },
        ]),
        pages: {
          login: { views: { ready: (props) => props.document.createTextNode(props.data) } },
          guarded: { views: { ready: (props) => props.document.createTextNode(props.data) } },
        },
      })
      const handle = served(
        ServerRouter.handler(app, { cache: testCache }),
        DocumentShell.layerDom({
          template: `<!doctype html><html><body><main id="view"></main></body></html>`,
          parse: parseHTML,
        }),
      )
      const response = yield* handle(new Request("https://app.test/privado/7"))
      expect(response.status).toBe(302)
      expect(response.headers.get("location")).toBe("https://app.test/entrar?next=%2Fprivado%2F7")
    }).pipe(Effect.provide(Layer.merge(layerMemory, headless))),
)

it.effect("a redirect to a route the tree does not mount is a bug of the app's: a defect, not a navigation", () =>
  Effect.gen(function* () {
    const elsewhere = Route.define({ id: "elsewhere", load: () => Effect.void })
    const lost = Route.define({ id: "lost", guard: () => Route.redirect(elsewhere), load: () => Effect.void })
    const memory = yield* Navigation.makeMemory("https://app.test/")
    const router = yield* Router.make({
      routes: Route.tree([
        { path: "/", route: catalog },
        { path: "/lost", route: lost },
      ]),
    }).pipe(Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)))
    yield* router.firstScreen
    yield* Effect.exit(router.navigate("/lost"))
    expect(memory.entries()).not.toContain("/elsewhere")
    expect(router.snapshot().screen.routeId).not.toBe("elsewhere")
  }).pipe(Effect.provide(Layer.merge(layerMemory, headless))),
)
