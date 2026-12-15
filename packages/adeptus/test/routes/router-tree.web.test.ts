// @vitest-environment happy-dom
import { Context, Effect, Layer, Schema } from "effect"
import { expect, expectTypeOf, it } from "vitest"
import { Route, Router } from "../../src"
import * as Navigation from "../../src/navigation"
import { WebRouter, start } from "../../src/web"
import * as Caches from "../../src/cache"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

class Label extends Context.Service<Label, string>()("test/router-tree/Label") {}

const team = Route.define({
  id: "team",
  params: Schema.Struct({ slug: Schema.String }),
  load: ({ params }) => Effect.succeed(params.slug),
})
const issue = Route.define({
  id: "issue",
  params: Schema.Struct({ slug: Schema.String, issue: Schema.FiniteFromString }),
  search: Schema.Struct({ tab: Schema.Literals(["notes", "history"]) }),
  load: ({ params }) => Effect.succeed(params.issue),
})
const detail = Route.define({
  id: "detail",
  params: Schema.Struct({ slug: Schema.String, issue: Schema.FiniteFromString }),
  load: () => Label,
})
const tree = Route.tree([
  {
    path: "/teams/:slug",
    layout: team,
    children: [{ path: "issues/:issue", layout: issue, index: detail }],
  },
])
class Site extends Router.Service<Site>()("test/router-tree/Site", tree) {}

const url = new URL("https://app.test/teams/core/issues/42?tab=notes")
const platform = Layer.mergeAll(Navigation.layerMemory(url.href), layerMemory, headless, Layer.succeed(Label, "detail"))

it("preserves the tree and discriminates each matched layout by routeId", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const router = yield* Router.make({ routes: tree })
      expectTypeOf(router.tree).toEqualTypeOf<typeof tree>()
      expect(router.tree).toBe(tree)

      const match = yield* router.tree.match(url)
      if (match._tag !== "Matched") throw new Error("Expected a matched page")
      expect(match.route).toBe(detail)
      expect(match.layouts.map((layout) => layout.routeId)).toEqual(["team", "issue"])
      for (const layout of match.layouts) {
        expectTypeOf(layout.routeId).toEqualTypeOf<"team" | "issue">()
        if (layout.routeId === "team") {
          expectTypeOf(layout.route).toEqualTypeOf<typeof team>()
          expectTypeOf(layout.params).toEqualTypeOf<{ readonly slug: string }>()
          // @ts-expect-error The outer layout has no issue parameter.
          expect(layout.params.issue).toBeUndefined()
        } else {
          expectTypeOf(layout.route).toEqualTypeOf<typeof issue>()
          expectTypeOf(layout.params.issue).toEqualTypeOf<number>()
          expectTypeOf(layout.search.tab).toEqualTypeOf<"notes" | "history">()
          expect(layout.params.issue).toBe(42)
        }
      }
    }).pipe(Effect.scoped, Effect.provide(platform)),
  ))

it("exposes the original tree through the router service and the running web app", async () => {
  const frame = ({ document }: { readonly document: Document }) => {
    const element = document.createElement("section")
    const outlet = document.createElement("div")
    outlet.dataset.routerOutlet = ""
    element.append(outlet)
    return element
  }
  const app = WebRouter.define({
    router: Site,
    pages: {
      team: { views: { ready: frame } },
      issue: { views: { ready: frame } },
      detail: { views: { ready: (props) => props.document.createTextNode(props.data) } },
    },
  })
  const fromService = await Effect.runPromise(Site.pipe(Effect.provide(Site.layer), Effect.provide(platform)))
  expectTypeOf(fromService.tree).toEqualTypeOf<typeof tree>()
  expect(fromService.tree).toBe(tree)

  const root = document.createElement("main")
  const labels: string[] = []
  const provider = Layer.fresh(
    Layer.effect(
      Label,
      Effect.sync(() => {
        labels.push("provided")
        return "detail"
      }),
    ),
  )
  const cache = Caches.memory.pipe(
    Layer.tap(() =>
      Effect.map(Label, (label) => {
        labels.push(label)
      }),
    ),
  )
  const running = await start(app, { root, navigation: Navigation.layerMemory(url.href), cache, provide: provider })
  try {
    expectTypeOf(running.router).toEqualTypeOf<WebRouter.Of<typeof app>>()
    expectTypeOf(running.router.tree).toEqualTypeOf<typeof tree>()
    expect(running.router.tree).toBe(tree)
    await Effect.runPromise(running.router.firstScreen)
    expect(root.textContent).toBe("detail")
    expect(labels).toEqual(["provided", "detail"])
  } finally {
    await running.dispose()
  }
})

it("matches a tree with no layouts with an empty array of type readonly never[]", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const home = Route.define({ id: "home", load: () => Effect.void })
      const flat = Route.tree([{ path: "/", route: home }])
      const router = yield* Router.make({ routes: flat })
      const match = yield* router.tree.match(new URL("/", url))
      if (match._tag !== "Matched") throw new Error("Expected home")
      expectTypeOf(match.layouts).toEqualTypeOf<ReadonlyArray<never>>()
      expect(match.layouts).toEqual([])
    }).pipe(Effect.scoped, Effect.provide(platform)),
  ))
