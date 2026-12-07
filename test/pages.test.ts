// @vitest-environment happy-dom
import { Effect, Exit, Layer } from "effect"
import { expect, it } from "vitest"
import { Route } from "../src/router"
import { Navigation } from "../src/router/advanced"
import { InvalidPages, Page, RootNotFound, WebRouter } from "../src/router/web"

const text = (value: string) => () => document.createTextNode(value)
const child = Route.define("/a/b", { id: "child", load: () => Effect.succeed("child") })
const grandchild = Route.define("/a/c/d", { id: "grandchild", load: () => Effect.succeed("grandchild") })
const inner = Route.define("/a/c", { id: "inner", load: () => Effect.succeed("inner"), children: [grandchild] })
const outer = Route.define("/a", { id: "outer", load: () => Effect.succeed("outer"), children: [child, inner] })
const home = Route.define("/", { id: "home", load: () => Effect.succeed("home") })
const routes = [home, outer]
// The same id, another route: not the tree's.
const impostor = Route.define("/a/c/d", { id: "grandchild", load: () => Effect.succeed("other") })

const all = [
  Page.of(home, { views: { ready: text("home") } }),
  Page.of(outer, { views: { ready: text("outer") } }),
  Page.of(child, { views: { ready: text("child") } }),
  Page.of(inner, { views: { ready: text("inner") } }),
  Page.of(grandchild, { views: { ready: text("grandchild") } }),
]

/** Builds the router with pages the types are told nothing about. */
const build = (pages: ReadonlyArray<Page.Any>, root: string | HTMLElement = document.createElement("main")) =>
  Effect.runPromise(Effect.exit(Effect.scoped(Layer.build(
    WebRouter.layer({
      routes,
      pages: pages as typeof all,
      root,
    }).pipe(Layer.provide(WebRouter.platform({ storage: "memory", navigation: Navigation.layerMemory("https://app.test/") }))),
  ))))

const failure = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isFailure(exit) ? exit.cause.reasons.find((reason) => reason._tag === "Fail")?.error : undefined

it("builds with one page for each route of the tree", async () => {
  expect(Exit.isSuccess(await build(all))).toBe(true)
})

it("fails, typed, with the pages missing, duplicated or of a route outside the tree", async () => {
  const missing = failure(await build(all.filter((page) => page.route !== grandchild)))
  expect(missing).toBeInstanceOf(InvalidPages)
  expect(missing).toMatchObject({ missing: ["grandchild"], duplicated: [], foreign: [] })

  const duplicated = failure(await build([...all, Page.of(child, { views: { ready: text("again") } })]))
  expect(duplicated).toMatchObject({ missing: [], duplicated: ["child"], foreign: [] })

  const foreign = failure(
    await build([...all.filter((page) => page.route !== grandchild), Page.of(impostor, { views: { ready: text("x") } })]),
  )
  expect(foreign).toMatchObject({ missing: ["grandchild"], duplicated: [], foreign: ["grandchild"] })
  expect((foreign as InvalidPages).message).toContain("grandchild")
})

it("fails, typed, when the root is not in the document", async () => {
  const exit = await build(all, "#nowhere")
  expect(failure(exit)).toBeInstanceOf(RootNotFound)
})
