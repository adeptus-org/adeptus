import { Effect, Result, Schema, SchemaGetter } from "effect"
import { expect, it } from "vite-plus/test"
import { InvalidSearch, InvalidTree, Route } from "../../src"
import type { HrefInput, RoutesOfTree } from "../../src"

const params = Schema.Struct({ id: Schema.String })
const revision = Schema.FiniteFromString
const workspace = Route.define({ id: "workspace", params, search: Schema.Struct({ revision }) })
const tabs = Route.define({ id: "tabs", params, search: Schema.Struct({ tab: Schema.optional(Schema.String) }) })
const overview = Route.define({ id: "overview", params })
const edit = Route.define({
  id: "edit",
  params,
  search: Schema.Struct({ revision, section: Schema.Literals(["title", "body"]) }),
})
const tree = Route.tree([
  {
    path: "/:id",
    layout: workspace,
    children: [
      {
        path: "tab",
        layout: tabs,
        index: overview,
        children: [{ path: "edit", route: edit }],
      },
    ],
  },
])

it("encodes layout fields for both index and child links and matches them back at each level", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      expect(tree.href(overview, { id: "a" }, { search: { revision: 8 } })).toBe("/a/tab?revision=8")
      const href = yield* tree.link(edit, { id: "a" }, { search: { revision: 8, tab: "a b", section: "body" } })
      expect(href).toBe("/a/tab/edit?revision=8&tab=a+b&section=body")
      expect(yield* tree.match(new URL(href, "https://app.test"))).toMatchObject({
        _tag: "Matched",
        routeId: "edit",
        search: { revision: 8, section: "body" },
        layouts: [{ search: { revision: 8 } }, { search: { tab: "a b" } }],
      })
      expect(tree.hrefResult(overview, { id: "a" }, { search: { revision: NaN } })).toMatchObject({
        failure: expect.any(InvalidSearch),
      })
      const other = Route.tree([{ path: "/:id", route: overview }])
      expect(other.href(overview, { id: "a" })).toBe("/a")
    }),
  ))

it("runs asynchronous layout codecs and accepts an omitted all-optional search", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const slow = Schema.String.pipe(
        Schema.decodeTo(Schema.String, {
          decode: SchemaGetter.transform((s) => s.slice(1)),
          encode: SchemaGetter.transformEffect((s) => Effect.promise(async () => "~" + s)),
        }),
      )
      const layout = Route.define({ id: "layout", search: Schema.Struct({ q: Schema.optional(slow) }) })
      const child = Route.define({ id: "child", params: Schema.Struct({}) })
      const links = Route.tree([{ path: "/", layout, index: child }])
      expect(links.href(child)).toBe("/")
      expect(Result.isFailure(links.hrefResult(child, { search: { q: "x" } }))).toBe(true)
      expect(yield* links.link(child, { search: { q: "x" } })).toBe("/?q=%7Ex")
    }),
  ))

it("rejects ambiguous search codecs only on the same branch", () => {
  const sibling = Route.define({ id: "sibling", params, search: Schema.Struct({ revision: Schema.String }) })
  expect(() => Route.tree([{ path: "/:id", layout: workspace, index: sibling }])).toThrow(InvalidTree)
  expect(() =>
    Route.tree([
      { path: "/:id", layout: workspace, index: overview },
      { path: "/other/:id", route: sibling },
    ]),
  ).not.toThrow()
})

export function checkLinks(target: typeof overview | typeof edit, input: HrefInput<RoutesOfTree<typeof tree>>) {
  tree.href(...input)
  tree.href(target, { id: "a" }, { search: { revision: 8, section: "title" } })
  // @ts-expect-error One destination needs the child's own section.
  tree.href(target, { id: "a" }, { search: { revision: 8 } })
  // @ts-expect-error An index also needs the outer layout's revision.
  tree.href(overview, { id: "a" })
  // @ts-expect-error It must be a decoded number.
  tree.hrefResult(overview, { id: "a" }, { search: { revision: "8" } })
  // @ts-expect-error Composing the layouts must not discard the child's own required fields.
  tree.link(edit, { id: "a" }, { search: { revision: 8 } })
  // @ts-expect-error The explicit descriptor generic cannot bypass the layout's contract.
  tree.href<typeof overview>(overview, { id: "a" })
}
