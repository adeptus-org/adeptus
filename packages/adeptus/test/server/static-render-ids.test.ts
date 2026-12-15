// A prerendered page names its render by its address: building the same page twice
// writes the same document, and two pages never share an id.
import { Layer } from "effect"
import { expect, it } from "vitest"
import { createServerEntry } from "../../src/server"
import { addressRenderIds, RenderIds } from "../../src/internal"
import { App, Page } from "../../src/web"
import { serverModule } from "../../src/vite/Entries"
import { parseAst } from "vite"

const home = Page.define({ path: "/", view: (_, ui) => ui.el("h1", {}, "Trails") })
const about = Page.define({ path: "/about", view: (_, ui) => ui.el("h1", {}, "About") })
const app = App.define({ pages: [home, about] })
const shell = "<html><body><main><!--router-view--></main><!--router-tail--></body></html>"

it("writes the same document for the same page in two builds", async () => {
  const build = async (path: string) => {
    // As the static entry the plugin generates: public documents, ids by address.
    const entry = createServerEntry(app, {
      headers: () => ({ "cache-control": "public, max-age=0" }),
      appLayer: Layer.succeed(RenderIds, addressRenderIds),
    })
    const html = await (await entry.render(new Request("http://prerender.local" + path), shell)).text()
    await entry.dispose()
    // When the page was built stays: the browser ages the entries it shipped by it.
    return html.replace(/,"sentAt":\d+/, "")
  }
  const first = await build("/about")
  expect(await build("/about")).toBe(first)
  expect(first).toContain('"page:/about"')
  expect(await build("/")).toContain('"page:/"')
})

it("gives the static entry the plugin generates its ids by address", () => {
  const entry = serverModule(false, true, true, false, false)
  expect(() => parseAst(entry)).not.toThrow()
  expect(entry).toContain("appLayer: Layer.succeed(RenderIds, addressRenderIds)")
  expect(serverModule(true, false, false, true, false)).not.toContain("appLayer")
})
