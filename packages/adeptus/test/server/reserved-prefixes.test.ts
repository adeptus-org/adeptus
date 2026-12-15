// An endpoint prefix never renders documents: a page under it is refused before serving.
import { expect, it } from "vitest"
import { createFetchHandler, createServerEntry } from "../../src/server"
import { App, Page } from "../../src/web"
import { checkPages } from "../../src/host/Dispatch"

const home = Page.define({ path: "/", view: (_, ui) => ui.el("p", {}) })
const keys = Page.define({ path: "/api/keys", view: (_, ui) => ui.el("p", {}) })

it("lists the app's pages, layouts' children included, and refuses one under an endpoint prefix", async () => {
  const app = App.define({
    pages: [home, App.layout({ path: "/api/keys", pages: [keys], view: (_, ui) => ui.outlet() })],
  })
  const entry = createServerEntry(app)
  expect(entry.pages).toEqual(["/", "/api/keys"])
  expect(() => checkPages(entry, {})).toThrow(
    expect.objectContaining({ _tag: "PageUnderEndpoint", page: "/api/keys", prefix: "/api" }),
  )
  expect(() => createFetchHandler(entry, { template: "" })).toThrow(/under the endpoint prefix \/api/)
  // Prefixes the app declares replace the defaults.
  expect(() => checkPages(entry, { apiPrefixes: ["/rpc"] })).not.toThrow()
  expect(() => checkPages({ pages: ["/:slug", "/apiary"] }, {})).not.toThrow()
  expect(() => checkPages({ pages: ["/reports"], apiPrefixes: ["/reports"] }, { apiPrefixes: [] })).toThrow(/\/reports/)
})
