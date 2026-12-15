import { Effect, Option, Schema } from "effect"
import { expect, it } from "@effect/vitest"
import { Route } from "../../src"
import { selfLinks } from "../../src/core/route/Links"
import { App, Page } from "../../src/web"

// A search field whose text is a list takes every value of its name, and a link
// repeats the name for each value.

const list = Route.define({
  id: "issues",
  search: Schema.Struct({
    label: Schema.Array(Schema.String),
    size: Schema.optional(Schema.Array(Schema.FiniteFromString)),
    q: Schema.optional(Schema.String),
  }),
  load: () => Effect.succeed("issues"),
})
const tree = Route.tree([{ path: "/issues", route: list }])
const match = (path: string) => tree.match(new URL(path, "https://app.test"))

it.effect("decodes every value of a list field, and the first of any other", () =>
  Effect.gen(function* () {
    expect(yield* match("/issues?label=bug&q=first&label=ui&size=2&q=second&size=3")).toMatchObject({
      _tag: "Matched",
      search: { label: ["bug", "ui"], size: [2, 3], q: "first" },
    })
    // A required list with no value in the URL is empty; an optional one stays absent.
    const empty = yield* match("/issues")
    expect(empty._tag === "Matched" && empty.search).toStrictEqual({ label: [] })
    expect(yield* match("/issues?size=2&size=many")).toMatchObject({ _tag: "Invalid", error: { fields: ["size"] } })
  }),
)

it.effect("repeats a list field's name in a link, and matches the link back", () =>
  Effect.gen(function* () {
    const href = tree.href(list, { search: { label: ["bug", "ui"], size: [2], q: "a" } })
    expect(href).toBe("/issues?label=bug&label=ui&size=2&q=a")
    expect(yield* match(href)).toMatchObject({ search: { label: ["bug", "ui"], size: [2], q: "a" } })
    expect(tree.href(list, { search: { label: [] } })).toBe("/issues")
  }),
)

it("keys data by every value of a list, in its order", () => {
  const keyAt = (search: string) => {
    const url = new URL(`/issues${search}`, "https://app.test")
    return list.cacheKey({ params: {}, search: { label: [] }, url }).name
  }
  expect(keyAt("?label=a&q=x&label=b")).toBe(keyAt("?q=x&label=a&label=b"))
  expect(keyAt("?label=a&label=b")).not.toBe(keyAt("?label=a"))
  expect(keyAt("?label=a&label=b")).not.toBe(keyAt("?label=b&label=a"))
})

it("keeps every value of another level's list when a page links to its own search", () => {
  const board = Route.define({ id: "board", search: Schema.Struct({ label: Schema.Array(Schema.String) }) })
  const card = Route.define({ id: "card", search: Schema.Struct({ tab: Schema.optional(Schema.String) }) })
  const nested = Route.tree([{ path: "/", layout: board, index: card }])
  const link = selfLinks(Option.some(nested), card, new URL("https://app.test/?label=a&tab=x&label=b"))
  expect(link({ search: { tab: "y" } })).toBe("/?label=a&label=b&tab=y")
})

it("lets a page declare a list field and link to it", () => {
  const labels = Page.define({
    path: "/labels",
    search: { label: Schema.Array(Schema.String) },
    view: (page, { el }) => el("p", {}, page.search.label.join(", ")),
  })
  const app = App.define({ pages: [labels] })
  expect(app.href(labels, { search: { label: ["a", "b c"] } })).toBe("/labels?label=a&label=b+c")
})

export function checkLinks() {
  tree.href(list, { search: { label: ["a"] } })
  // @ts-expect-error A list field takes a list.
  tree.href(list, { search: { label: "a" } })
}
