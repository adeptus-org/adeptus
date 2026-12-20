import { Context } from "effect"
import { expect, it } from "vitest"
import { Route } from "../../src"
import { inertUrl } from "../../src/renderer/Urls"
import { renderHeadTags } from "../../src/screen/page/Head"
import { Page } from "../../src/web"

const article = Route.define({ id: "article" })
const page = {
  _tag: "Ready" as const,
  data: null,
  params: {},
  search: {},
  url: new URL("https://app.test/a"),
  href: "/a",
  under: { routeId: null, href: "/a", params: {} },
}

it("a head may mix name and property meta tags, and writes only the attributes each defines", () => {
  // The list is inferred as one shape with the other shape's keys optional and undefined.
  const tags = [
    { name: "description", content: "An article" },
    { property: "og:title", content: "Article" },
  ]
  const spec = Page.head(article, () => ({ meta: tags, links: [{ rel: "canonical", href: "/a", media: undefined }] }))
  expect(spec.evaluate(page, Context.empty())).toStrictEqual({
    meta: [
      { name: "description", content: "An article" },
      { property: "og:title", content: "Article" },
    ],
    links: [{ rel: "canonical", href: "/a" }],
  })
  for (const tag of spec.evaluate(page, Context.empty()).meta ?? []) {
    expect(Object.values(tag).every((value) => typeof value === "string")).toBe(true)
  }
})

it("writes a head address that would run script as an inert one, for the server's HTML and the browser's head alike", () => {
  const spec = Page.head(article, () => ({
    htmlAttributes: { manifest: "javascript:alert(1)", lang: "en" },
    meta: [{ property: "og:url", content: "javascript:alert(1)" }],
    links: [
      { rel: "stylesheet", href: " java\tscript:alert(1)" },
      { rel: "icon", href: "data:text/html,<script>alert(1)</script>" },
      { rel: "icon", href: "data:image/png;base64,AAAA" },
      { rel: "canonical", href: "/a" },
    ],
  }))
  // Both renderers write what `evaluate` gives them: the server's `renderHeadTags` and
  // the browser outlet's head reconciler.
  const head = spec.evaluate(page, Context.empty())
  expect(head.links).toStrictEqual([
    { rel: "stylesheet", href: inertUrl },
    { rel: "icon", href: inertUrl },
    { rel: "icon", href: "data:image/png;base64,AAAA" },
    { rel: "canonical", href: "/a" },
  ])
  expect(head.htmlAttributes).toStrictEqual({ manifest: inertUrl, lang: "en" })
  // A meta's `content` is text for crawlers, not an address the browser follows.
  expect(head.meta).toStrictEqual([{ property: "og:url", content: "javascript:alert(1)" }])
  expect(renderHeadTags({ links: head.links ?? [] })).not.toMatch(/script:alert|data:text/)
})
