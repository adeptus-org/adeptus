// A ready page the server could not draw goes out with an empty outlet: in development
// the generated browser entry says so in the console, as the terminal already does.
import { expect, it } from "vitest"
import { parseAst } from "vite"
import { createServerEntry } from "../../src/server"
import { App, Page } from "../../src/web"
import { clientModule, undrawnWarning } from "../../src/vite/Entries"

const embed = Page.define({ path: "/", view: (_, ui) => ui.el("iframe", { src: "https://maps.test" }) })
const app = App.define({ pages: [embed] })

it("warns in the console of a development page the server could not draw", async () => {
  const entry = createServerEntry(app)
  const html = await (
    await entry.render(
      new Request("https://app.test/"),
      "<html><body><main><!--router-view--></main><!--router-tail--></body></html>",
    )
  ).text()
  await entry.dispose()
  const state = html.match(/<script type="application\/json" id="router-state">([^<]*)<\/script>/)?.[1] ?? ""
  // What the generated entry looks for in the payload: a ready screen not drawn.
  expect(state).toMatch(/"screen":"Ready"/)
  expect(state).toMatch(/"rendered":false/)
  const client = clientModule(true, false)
  expect(() => parseAst(client)).not.toThrow()
  expect(client).toContain("console.warn(" + JSON.stringify(undrawnWarning) + ")")
  expect(client.indexOf("console.warn(")).toBeGreaterThan(client.indexOf("if (import.meta.hot)"))
})
