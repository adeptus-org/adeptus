// @vitest-environment happy-dom
// A view that throws is the page's failure whether the commit waits for its data or not:
// an immediate page does not stay on its loading view.
import { Effect, Schema } from "effect"
import { expect, it } from "vitest"
import * as Navigation from "../../src/navigation"
import { App, Page, start } from "../../src/web"

it.each(["immediate", "when-ready"] as const)(
  "draws the error screen of a page whose view throws: %s",
  async (commit) => {
    const home = Page.define({ path: "/", view: (_, ui) => ui.el("h1", {}, "Home") })
    const failure = new Error("cannot draw")
    const load = { success: Schema.String, run: () => Effect.as(Effect.sleep(5), "data") }
    const own = Page.define({
      path: "/own",
      commit,
      load,
      screens: {
        loading: (_, ui) => ui.el("p", {}, "Opening"),
        error: ({ error }, ui) => ui.el("p", {}, error._tag),
      },
      view: () => {
        throw failure
      },
    })
    const plain = Page.define({
      path: "/plain",
      commit,
      load,
      view: () => {
        throw failure
      },
    })
    const shell = App.layout({
      path: "/",
      view: (_, ui) => ui.el("div", {}, ui.outlet("main")),
      pages: [home, own, plain],
    })
    const app = App.define({ pages: [shell], screens: { error: Page.screen((_, ui) => ui.el("p", {}, "App error")) } })
    document.body.innerHTML = '<div id="view"></div>'
    const running = await start(app, { root: "#view", navigation: Navigation.layerMemory("https://example.org/") })
    const shown = () => document.querySelector("#view")?.textContent
    try {
      // A navigation that waits for its data also tells whoever asked for it.
      await running.navigate("/own").catch((error: unknown) => expect(error).toBe(failure))
      await expect.poll(shown).toBe("LoadDefect")
      await running.navigate("/plain").catch((error: unknown) => expect(error).toBe(failure))
      await expect.poll(shown).toBe("App error")
      await running.navigate("/")
      await expect.poll(shown).toBe("Home")
    } finally {
      await running.dispose()
      document.body.replaceChildren()
    }
  },
)
