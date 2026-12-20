// @vitest-environment happy-dom
// A screen drawn by a navigation takes the focus to its page, unless the reader put it
// meanwhile on something of a layout that stays.
import { Effect, Schema } from "effect"
import { expect, it } from "vitest"
import * as Navigation from "../../src/navigation"
import { App, Page, start } from "../../src/web"

it("moves the focus to the page, but not out of a field typed in while the page loaded", async () => {
  const gates = new Map<string, PromiseWithResolvers<void>>()
  const gate = (id: string) => {
    const made = gates.get(id) ?? Promise.withResolvers<void>()
    gates.set(id, made)
    return made
  }
  const home = Page.define({ path: "/", view: (_, ui) => ui.el("h1", {}, "Home") })
  const item = Page.define({
    path: "/items/:id",
    params: { id: Schema.String },
    load: {
      success: Schema.String,
      run: ({ params }) =>
        Effect.as(
          Effect.promise(() => gate(params.id).promise),
          "Item " + params.id,
        ),
    },
    view: (page, ui) => ui.el("h1", { tabindex: -1, "data-router-focus": "" }, page.data),
  })
  const shell = App.layout({
    path: "/",
    view: (_, ui) => ui.el("div", {}, ui.el("input", { name: "filter" }), ui.outlet("main")),
    pages: [home, item],
  })
  const app = App.define({ pages: [shell] })
  document.body.innerHTML = '<div id="view"></div>'
  const running = await start(app, { root: "#view", navigation: Navigation.layerMemory("https://example.org/") })
  try {
    await expect.poll(() => document.querySelector("h1")?.textContent).toBe("Home")
    gate("1").resolve()
    await running.navigate("/items/1")
    await expect.poll(() => document.querySelector("h1")?.textContent).toBe("Item 1")
    expect(document.activeElement).toBe(document.querySelector("h1"))

    const opening = running.navigate("/items/2")
    const input = document.querySelector("input")
    input?.focus()
    expect(document.activeElement).toBe(input)
    gate("2").resolve()
    await opening
    await expect.poll(() => document.querySelector("h1")?.textContent).toBe("Item 2")
    expect(document.activeElement).toBe(input)
  } finally {
    for (const one of gates.values()) one.resolve()
    await running.dispose()
    document.body.replaceChildren()
  }
})

it("moves the focus to the element the screens are drawn in when the page marks nowhere", async () => {
  const home = Page.define({ path: "/", view: (_, ui) => ui.el("a", { href: "/about" }, "About") })
  const about = Page.define({ path: "/about", view: (_, ui) => ui.el("h1", {}, "About") })
  const app = App.define({ pages: [home, about] })
  document.body.innerHTML = '<div id="view"></div>'
  const running = await start(app, { root: "#view", navigation: Navigation.layerMemory("https://example.org/") })
  try {
    await expect.poll(() => document.querySelector("a")?.textContent).toBe("About")
    await running.navigate("/about")
    await expect.poll(() => document.querySelector("h1")?.textContent).toBe("About")
    const view = document.querySelector("#view")
    expect(document.activeElement).toBe(view)
    expect(view?.getAttribute("tabindex")).toBe("-1")
  } finally {
    await running.dispose()
    document.body.replaceChildren()
  }
})
