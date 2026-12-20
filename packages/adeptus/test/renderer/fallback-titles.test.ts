// A failure without its own title keeps its layouts' metadata but replaces their title.
import { Effect, Schema } from "effect"
import { expect, it } from "vitest"
import { createServerEntry } from "../../src/server"
import { App, Page } from "../../src/web"

class Gone extends Schema.TaggedError<Gone>()("Gone", {}) {}

const broken = Page.define({
  path: "/docs/broken",
  load: { success: Schema.String, error: Gone, run: () => Effect.fail(new Gone()) },
  ssr: true,
  head: (page) => (page._tag === "Ready" ? { title: page.data } : { meta: [{ name: "robots", content: "noindex" }] }),
  view: (page, ui) => ui.el("p", {}, page.data),
})
const docs = App.layout({
  path: "/docs",
  load: { success: Schema.String, run: () => Effect.succeed("Docs") },
  ssr: true,
  head: (page) => ({
    title: page._tag === "Ready" ? page.data : "Offline",
    meta: [{ name: "description", content: "The docs" }],
  }),
  view: (_, ui) => ui.el("div", {}, ui.outlet()),
  pages: [broken],
})
const app = App.define({ pages: [docs] })
const shell = "<html><head></head><body><main><!--router-view--></main><!--router-tail--></body></html>"
const entry = createServerEntry(app)
const render = async (path: string) => {
  const response = await entry.render(new Request("https://docs.test" + path), shell)
  return { status: response.status, html: await response.text() }
}

it("titles a page no route has", async () => {
  const { status, html } = await render("/nope")
  expect(status).toBe(404)
  expect(html).toContain("<title>Page not found</title>")
})

it("titles a page that could not be loaded and keeps its layouts' heads", async () => {
  const { status, html } = await render("/docs/broken")
  expect(status).toBe(422)
  expect(html).toContain("<title>This page could not be opened</title>")
  expect(html).toContain('content="noindex"')
  expect(html).toContain('content="The docs"')
})
