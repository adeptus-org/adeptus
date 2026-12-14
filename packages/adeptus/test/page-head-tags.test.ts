import { Context } from "effect"
import { expect, it } from "vitest"
import { Route } from "../src"
import { Page } from "../src/web"

const article = Route.define({ id: "article" })
const page = { data: null, params: {}, search: {}, url: new URL("https://app.test/a"), href: "/a", under: { routeId: null, href: "/a", params: {} } }

it("a head may mix name and property meta tags, and writes only the attributes each defines", () => {
  // The list is inferred as one shape with the other shape's keys optional and undefined.
  const tags = [{ name: "description", content: "An article" }, { property: "og:title", content: "Article" }]
  const spec = Page.head(article, () => ({ meta: tags, links: [{ rel: "canonical", href: "/a", media: undefined }] }))
  expect(spec.evaluate(page, Context.empty())).toStrictEqual({
    meta: [{ name: "description", content: "An article" }, { property: "og:title", content: "Article" }],
    links: [{ rel: "canonical", href: "/a" }],
  })
  for (const tag of spec.evaluate(page, Context.empty()).meta ?? []) {
    expect(Object.values(tag).every((value) => typeof value === "string")).toBe(true)
  }
})
