// `tree.match(url)`: where an address leads in a tree, typed by its routes, with only
// the routes' schemas run. No history, store or session; no guard, no load, no fetcher.
import { Context, Effect, Layer, Schema, SchemaGetter } from "effect"
import { expect, expectTypeOf, it } from "@effect/vitest"
import { InvalidRouteParams, InvalidSearch, Query, Route, Router } from "../../src"
import * as Navigation from "../../src/navigation"
import type { Given, TreeMatch } from "../../src"
import { match as routerMatch, rootsOf } from "../../src/core/route/Route"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

const counts = { guards: 0, loads: 0, described: 0, fetched: 0, encoded: 0 }

/** Text whose encoding is asynchronous and counted: what making a query's key runs. */
const countedText = Schema.String.pipe(
  Schema.decodeTo(Schema.String, {
    decode: SchemaGetter.transform((text) => text),
    encode: SchemaGetter.transformEffect((text) => Effect.sync(() => (counts.encoded++, text))),
  }),
)
/** A finite number whose decoding is asynchronous. */
const laterNumber = Schema.String.pipe(
  Schema.decodeTo(Schema.Finite, {
    decode: SchemaGetter.transformEffect((text) => Effect.promise(() => Promise.resolve(Number(text)))),
    encode: SchemaGetter.transform((value) => String(value)),
  }),
)

class User extends Context.Service<User, string>()("test/tree-match/User") {}
const signedIn = () =>
  Effect.sync(() => {
    counts.guards++
  })

class ByName extends Query.Service<ByName>()("test/tree-match/ByName", {
  args: { name: countedText },
  success: Schema.String,
}) {
  static readonly layer = this.toLayer(({ name }) => Effect.sync(() => (counts.fetched++, name)))
}

const team = Route.define({
  id: "team",
  params: Schema.Struct({ team: Schema.String.check(Schema.isMinLength(2)) }),
  guard: signedIn,
  provides: Layer.succeed(User, "ada"),
  load: ({ params }) => Effect.sync(() => (counts.loads++, params.team)),
})
const member = Route.define({
  id: "member",
  params: Schema.Struct({ team: Schema.String, name: Schema.String }),
  query: ({ params }) => (counts.described++, Route.query(ByName, { name: params.name })),
})
const issue = Route.define({
  id: "issue",
  params: Schema.Struct({ team: Schema.String, number: laterNumber }),
  search: Schema.Struct({ tab: Schema.Literals(["comments", "history"]) }),
  load: ({ params }) => Effect.sync(() => (counts.loads++, params.number)),
})
const newIssue = Route.define({
  id: "new-issue",
  params: Schema.Struct({ team: Schema.String }),
  load: () => Effect.succeed("new"),
})
const home = Route.define({ id: "home", load: () => Effect.sync(() => (counts.loads++, "home")) })

// `new` is given after `:number`: the static segment still wins.
const tree = Route.tree([
  { path: "/", route: home },
  {
    path: "/teams/:team",
    layout: team,
    children: [
      { path: "issues/:number", route: issue },
      { path: "issues/new", route: newIssue },
      { path: "members/:name", route: member },
    ],
  },
])

const at = (href: string) => tree.match(new URL(href, "https://app.test"))

it("needs nothing to run, and is typed by the tree", () => {
  const matching = tree.match(new URL("https://app.test/"))
  // Each route as the tree holds it, marked with what its place gives it: the team's
  // Layer gives the User to the layout and to the routes under it, and nothing to home.
  // The team layout has a client loader, so no ready view below it renders on the server.
  type Under<R> = Given<R, User> & { readonly "~clientView"?: true }
  expectTypeOf(matching).toEqualTypeOf<
    Effect.Effect<
      TreeMatch<
        | Given<typeof home, never>
        | Under<typeof team>
        | Under<typeof issue>
        | Under<typeof newIssue>
        | Under<typeof member>,
        typeof team
      >
    >
  >()
})

it.effect("says an address no route takes is not found", () =>
  Effect.gen(function* () {
    expect(yield* at("/nowhere")).toEqual({ _tag: "NotFound" })
    expect(yield* at("/teams/core/issues")).toEqual({ _tag: "NotFound" })
  }),
)

it.effect("decodes a page's params and query with its schemas, asynchronous ones included, under its layouts", () =>
  Effect.gen(function* () {
    const found = yield* at("/teams/core/issues/12?tab=history")
    expect(found).toMatchObject({
      _tag: "Matched",
      routeId: "issue",
      route: issue,
      params: { team: "core", number: 12 },
      search: { tab: "history" },
      layouts: [{ routeId: "team", route: team, params: { team: "core" }, search: {} }],
    })
    if (found._tag === "Matched" && found.routeId === "issue") {
      expectTypeOf(found.params.number).toEqualTypeOf<number>()
      expectTypeOf(found.search.tab).toEqualTypeOf<"comments" | "history">()
      expectTypeOf(found.layouts[0]!.params).toEqualTypeOf<{ readonly team: string }>()
    }
    if (found._tag === "Matched" && found.routeId === "home") {
      // @ts-expect-error Home has no params.
      expect(found.params.team).toBeUndefined()
    }
  }),
)

it.effect("ranks a static segment over a param, whatever order the routes were given in", () =>
  Effect.gen(function* () {
    expect(yield* at("/teams/core/issues/new")).toMatchObject({
      _tag: "Matched",
      routeId: "new-issue",
      params: { team: "core" },
    })
    expect(yield* at("/teams/core/issues/7?tab=comments")).toMatchObject({ _tag: "Matched", routeId: "issue" })
  }),
)

it.effect("says which route's address does not decode, and why: a page's params, its query, or a layout's params", () =>
  Effect.gen(function* () {
    const number = yield* at("/teams/core/issues/x?tab=comments")
    expect(number).toMatchObject({ _tag: "Invalid", routeId: "issue", layouts: [{ routeId: "team" }] })
    expect(number._tag === "Invalid" && number.error).toBeInstanceOf(InvalidRouteParams)

    const tab = yield* at("/teams/core/issues/7?tab=everything")
    expect(tab).toMatchObject({ _tag: "Invalid", routeId: "issue" })
    expect(tab._tag === "Invalid" && tab.error).toBeInstanceOf(InvalidSearch)

    // The layout's own param is too short: the chain stops there, nothing under it decodes.
    const layout = yield* at("/teams/x/issues/7?tab=comments")
    expect(layout).toMatchObject({ _tag: "Invalid", routeId: "team", route: team, layouts: [] })
    expect(layout._tag === "Invalid" && layout.error).toBeInstanceOf(InvalidRouteParams)
  }),
)

it.effect("runs no guard, no load, no description of a query, no key codec and no fetcher", () =>
  Effect.gen(function* () {
    counts.guards = counts.loads = counts.described = counts.fetched = counts.encoded = 0
    yield* at("/")
    yield* at("/teams/core/issues/12?tab=history")
    expect(yield* at("/teams/core/members/grace")).toMatchObject({
      _tag: "Matched",
      routeId: "member",
      params: { name: "grace" },
    })
    expect(counts).toEqual({ guards: 0, loads: 0, described: 0, fetched: 0, encoded: 0 })

    // The router's own matching, by contrast, describes the load and makes its key.
    yield* routerMatch(rootsOf(tree), new URL("https://app.test/teams/core/members/linus"))
    expect([counts.described, counts.encoded]).toEqual([1, 1])
  }),
)

it.effect.each([true, false])(
  "selects the most specific complete page and keeps its layout (generic first: %s)",
  (genericFirst) => {
    const generic = Route.define({
      id: "product",
      params: Schema.Struct({ id: Schema.String }),
      load: ({ params }) => Effect.succeed(params.id),
    })
    const layout = Route.define({ id: "shop", load: () => Effect.succeed({ title: "Shop" }) })
    const labels = Query.define("test/tree-match/labels", {
      args: { price: Schema.Number },
      success: Schema.String,
      fetch: ({ price }) => Effect.succeed(String(price)),
    })
    const special = Route.define({
      id: "new-product",
      search: Schema.Struct({ price: Schema.FiniteFromString }),
      load: ({ search }) => (search.price < 0 ? Effect.fail("negative" as const) : Effect.succeed(search.price)),
      resources: ({ data }) => ({ label: Route.query(labels, { price: data }) }),
      onLoadError: "destination",
    })
    const branch = { path: "/shop", layout, children: [{ path: "new", route: special }] } as const
    const fallback = { path: "/shop/:id", route: generic } as const
    const routes = genericFirst ? Route.tree([fallback, branch]) : Route.tree([branch, fallback])
    const platform = Layer.mergeAll(layerMemory, headless, Navigation.layerMemory("https://app.test/shop/ordinary"))
    return Effect.gen(function* () {
      const url = new URL("https://app.test/shop/new?price=8")
      const matched = yield* routes.match(url)
      if (matched._tag !== "Matched" || matched.routeId !== special.id) throw new Error("Expected the static page")
      expect(matched.route).toBe(special)
      expectTypeOf(matched.search.price).toEqualTypeOf<number>()
      expect(matched.layouts.map((one) => one.route)).toEqual([layout])
      expect(yield* routes.match(new URL("/shop/new?price=x", url))).toMatchObject({
        _tag: "Invalid",
        route: special,
      })

      const router = yield* Router.make({ routes })
      yield* router.firstScreen
      const before = router.snapshot().screen
      if (before._tag !== "Ready" || before.routeId !== generic.id) throw new Error("Expected the generic page")
      expectTypeOf(before.params.id).toEqualTypeOf<string>()
      expect(before.data).toBe("ordinary")
      yield* router.navigate(url.href)
      const after = router.snapshot().screen
      if (after._tag !== "Ready" || after.routeId !== special.id) throw new Error("Expected the static page")
      expectTypeOf(after.data).toEqualTypeOf<number>()
      expect(after.data).toBe(8)
      expect(after.layouts.map((one) => one.data.title)).toEqual(["Shop"])
      expect(after.resources.label).toBeDefined()
      if (after.resources.label._tag === "Ready") expectTypeOf(after.resources.label.value).toEqualTypeOf<string>()
      yield* Effect.result(router.navigate("/shop/new?price=-1"))
      const failed = router.snapshot().screen
      if (failed._tag !== "Failed" || failed.routeId !== special.id || failed.error._tag !== "LoadFailed")
        throw new Error("Expected the static page's error")
      expectTypeOf(failed.error.error).toEqualTypeOf<"negative">()
      expect(failed.error.error).toBe("negative")
    }).pipe(Effect.provide(platform))
  },
)

it.effect("keeps an empty layout mounted without claiming a URL or shadowing a page", () =>
  Effect.gen(function* () {
    const empty = Route.define({ id: "empty", load: () => Effect.succeed("layout") })
    const leaf = Route.define({ id: "leaf", load: () => Effect.succeed(42) })
    const layout = { path: "/", layout: empty, children: [] } as const
    const page = { path: "/", route: leaf } as const
    const url = new URL("https://app.test/")
    const layoutOnly = Route.tree([layout])
    expect(layoutOnly.href(empty)).toBe("/")
    expect(yield* layoutOnly.match(url)).toEqual({ _tag: "NotFound" })
    for (const tree of [Route.tree([layout, page]), Route.tree([page, layout])]) {
      expect(yield* tree.match(url)).toMatchObject({ _tag: "Matched", route: leaf, layouts: [] })
    }
    // The role belongs to the mount. The same descriptor is a page in this tree.
    const independent = Route.tree([{ path: "/", route: empty }])
    expect(yield* independent.match(url)).toMatchObject({ _tag: "Matched", route: empty })
    expect(yield* layoutOnly.match(url)).toEqual({ _tag: "NotFound" })
  }),
)
