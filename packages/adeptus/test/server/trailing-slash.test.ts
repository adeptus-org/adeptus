// A document's address can be held to one spelling: the other is a permanent 308 to it,
// answered before any guard or loader runs. By default both are served as they came.
import { expect, it } from "vitest"
import { createServerEntry } from "../../src/server"
import { App, Page } from "../../src/web"

const docs = Page.define({ path: "/docs", view: (_, ui) => ui.el("h1", {}, "Docs") })
const home = Page.define({ path: "/", view: (_, ui) => ui.el("h1", {}, "Home") })
const app = App.define({ pages: [home, docs] })
const shell = "<html><body><main><!--router-view--></main><!--router-tail--></body></html>"
const get = async (entry: ReturnType<typeof createServerEntry>, path: string) => {
  const response = await entry.render(new Request("https://site.test" + path), shell)
  return { status: response.status, location: response.headers.get("location") }
}

it("redirects to the address without a trailing slash", async () => {
  const entry = createServerEntry(app, { trailingSlash: "never" })
  expect(await get(entry, "/docs/?tab=api")).toEqual({ status: 308, location: "/docs?tab=api" })
  expect(await get(entry, "/docs")).toEqual({ status: 200, location: null })
  expect(await get(entry, "/")).toEqual({ status: 200, location: null })
  await entry.dispose()
})

it("redirects to the address with a trailing slash, but not a file's", async () => {
  const entry = createServerEntry(app, { trailingSlash: "always" })
  expect(await get(entry, "/docs")).toEqual({ status: 308, location: "/docs/" })
  expect((await get(entry, "/robots.txt")).status).not.toBe(308)
  await entry.dispose()
})

it("serves both spellings by default", async () => {
  const entry = createServerEntry(app)
  expect((await get(entry, "/docs/")).status).not.toBe(308)
  await entry.dispose()
})
