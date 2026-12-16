// @vitest-environment happy-dom
// An immediate commit draws its loading view inside the layouts it shares with the
// screen before: they stay the same elements, with whatever state they hold.
import { Effect, Schema } from "effect"
import { expect, it } from "vitest"
import * as Navigation from "../../src/navigation"
import { App, Page, start } from "../../src/web"

it("keeps the shared layouts mounted while an immediate destination loads", async () => {
  const gate = Promise.withResolvers<void>()
  const home = Page.define({ path: "/", view: (_, ui) => ui.el("h1", {}, "Home") })
  const slow = Page.define({
    path: "/slow",
    commit: "immediate",
    load: {
      success: Schema.String,
      run: () =>
        Effect.as(
          Effect.promise(() => gate.promise),
          "Slow",
        ),
    },
    screens: { loading: (_, ui) => ui.el("p", {}, "Opening") },
    view: (page, ui) => ui.el("h1", {}, page.data),
  })
  const shell = App.layout({
    path: "/",
    view: (_, ui) => ui.el("div", {}, ui.el("nav", {}, ui.el("input", { name: "filter" })), ui.outlet("main")),
    pages: [home, slow],
  })
  const app = App.define({ pages: [shell] })
  document.body.innerHTML = '<div id="view"></div>'
  const running = await start(app, { root: "#view", navigation: Navigation.layerMemory("https://example.org/") })
  try {
    await expect.poll(() => document.querySelector("h1")?.textContent).toBe("Home")
    const nav = document.querySelector("nav")
    const input = document.querySelector("input")
    expect(nav).not.toBeNull()
    if (input) input.value = "kept"
    const opening = running.navigate("/slow")
    await expect.poll(() => document.querySelector("main")?.textContent).toBe("Opening")
    expect(document.querySelector("nav")).toBe(nav)
    expect(document.querySelector("input")?.value).toBe("kept")
    gate.resolve()
    await opening
    await expect.poll(() => document.querySelector("h1")?.textContent).toBe("Slow")
    expect(document.querySelector("nav")).toBe(nav)
  } finally {
    gate.resolve()
    await running.dispose()
    document.body.replaceChildren()
  }
})
