// `tree.match(url)`: where an address leads in a tree, typed by its routes, with only
// the routes' schemas run. No history, store or session; no guard, no load, no fetcher.
import { Context, Effect, Schema, SchemaGetter } from "effect"
import { expect, expectTypeOf, it } from "vitest"
import { InvalidRouteParams, InvalidSearch, Query, Route } from "../src/router"
import type { TreeMatch } from "../src/router"
import { match as routerMatch } from "../src/router/core/Route"

const counts = { guards: 0, loads: 0, described: 0, fetched: 0, encoded: 0 }

/** Text whose encoding is asynchronous and counted: what making a query's key runs. */
const countedText = Schema.String.pipe(Schema.decodeTo(Schema.String, {
  decode: SchemaGetter.transform((text) => text),
  encode: SchemaGetter.transformEffect((text) => Effect.sync(() => (counts.encoded++, text))),
}))
/** A finite number whose decoding is asynchronous. */
const laterNumber = Schema.String.pipe(Schema.decodeTo(Schema.Finite, {
  decode: SchemaGetter.transformEffect((text) => Effect.promise(() => Promise.resolve(Number(text)))),
  encode: SchemaGetter.transform((value) => String(value)),
}))

class User extends Context.Service<User, string>()("test/tree-match/User") {}
const signedIn = Route.guard(Effect.sync(() => (counts.guards++, Context.make(User, "ada"))))

class ByName extends Query.Service<ByName>()("test/tree-match/ByName", { args: { name: countedText }, success: Schema.String }) {
  static readonly layer = this.toLayer(({ name }) => Effect.sync(() => (counts.fetched++, name)))
}

const team = Route.define({
  id: "team",
  params: Schema.Struct({ team: Schema.String.check(Schema.isMinLength(2)) }),
  guards: [signedIn],
  load: ({ params }) => Effect.sync(() => (counts.loads++, params.team)),
})
const member = Route.define({
  id: "member",
  params: Schema.Struct({ team: Schema.String, name: Schema.String }),
  load: ({ params }) => (counts.described++, Route.query(ByName, { name: params.name })),
})
const issue = Route.define({
  id: "issue",
  params: Schema.Struct({ team: Schema.String, number: laterNumber }),
  search: Schema.Struct({ tab: Schema.Literals(["comments", "history"]) }),
  load: ({ params }) => Effect.sync(() => (counts.loads++, params.number)),
})
const newIssue = Route.define({ id: "new-issue", params: Schema.Struct({ team: Schema.String }), load: () => Effect.succeed("new") })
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

const at = (href: string) => Effect.runPromise(tree.match(new URL(href, "https://app.test")))

it("needs nothing to run, and is typed by the tree", () => {
  const matching = tree.match(new URL("https://app.test/"))
  expectTypeOf(matching).toEqualTypeOf<Effect.Effect<TreeMatch<typeof home | typeof team | typeof issue | typeof newIssue | typeof member, typeof team>>>()
})

it("says an address no route takes is not found", async () => {
  expect(await at("/nowhere")).toEqual({ _tag: "NotFound" })
  expect(await at("/teams/core/issues")).toEqual({ _tag: "NotFound" })
})

it("decodes a page's params and query with its schemas, asynchronous ones included, under its layouts", async () => {
  const found = await at("/teams/core/issues/12?tab=history")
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
    void found.params.team
  }
})

it("ranks a static segment over a param, whatever order the routes were given in", async () => {
  expect(await at("/teams/core/issues/new")).toMatchObject({ _tag: "Matched", routeId: "new-issue", params: { team: "core" } })
  expect(await at("/teams/core/issues/7?tab=comments")).toMatchObject({ _tag: "Matched", routeId: "issue" })
})

it("says which route's address does not decode, and why: a page's params, its query, or a layout's params", async () => {
  const number = await at("/teams/core/issues/x?tab=comments")
  expect(number).toMatchObject({ _tag: "Invalid", routeId: "issue", layouts: [{ routeId: "team" }] })
  expect(number._tag === "Invalid" && number.error).toBeInstanceOf(InvalidRouteParams)

  const tab = await at("/teams/core/issues/7?tab=everything")
  expect(tab).toMatchObject({ _tag: "Invalid", routeId: "issue" })
  expect(tab._tag === "Invalid" && tab.error).toBeInstanceOf(InvalidSearch)

  // The layout's own param is too short: the chain stops there, nothing under it decodes.
  const layout = await at("/teams/x/issues/7?tab=comments")
  expect(layout).toMatchObject({ _tag: "Invalid", routeId: "team", route: team, layouts: [] })
  expect(layout._tag === "Invalid" && layout.error).toBeInstanceOf(InvalidRouteParams)
})

it("runs no guard, no load, no description of a query, no key codec and no fetcher", async () => {
  counts.guards = counts.loads = counts.described = counts.fetched = counts.encoded = 0
  await at("/")
  await at("/teams/core/issues/12?tab=history")
  expect(await at("/teams/core/members/grace")).toMatchObject({ _tag: "Matched", routeId: "member", params: { name: "grace" } })
  expect(counts).toEqual({ guards: 0, loads: 0, described: 0, fetched: 0, encoded: 0 })

  // The router's own matching, by contrast, describes the load and makes its key.
  await Effect.runPromise(routerMatch(tree.mounted, new URL("https://app.test/teams/core/members/linus")))
  expect([counts.described, counts.encoded]).toEqual([1, 1])
})
