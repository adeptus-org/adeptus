// @vitest-environment happy-dom
// Page.define takes a view that loads in a module of its own, beside the page's data,
// so a bundler can keep it out of the app's first chunk.
import { Effect, Schema } from "effect"
import { expect, it } from "vitest"
import * as Navigation from "../../src/navigation"
import { App, Page, start } from "../../src/web"

let imported = 0
export const lazyNote = Page.define({
  path: "/notes/:id",
  params: { id: Schema.String },
  load: ({ params }) => Effect.succeed({ title: "Note " + params.id.toUpperCase() }),
  view: Page.lazy(async () => {
    imported++
    return (await import("../support/lazy-note.view")).noteView
  }),
})
const home = Page.define({
  path: "/",
  view: (page, ui) => ui.el("a", { href: page.href(lazyNote, { id: "a" }) }, "A note"),
})

it("a page's view given as Page.lazy loads its module once, when the page is first drawn", async () => {
  document.body.innerHTML = '<main id="view"></main>'
  const app = App.define({ pages: [home, lazyNote] })
  const running = await start(app, { root: "#view", navigation: Navigation.layerMemory("https://app.test/") })
  try {
    expect(imported).toBe(0)
    await running.navigate(app.href(lazyNote, { id: "a" }))
    expect(document.querySelector("h1")?.textContent).toBe("Note A a")
    await running.navigate(app.href(lazyNote, { id: "b" }))
    expect(document.querySelector("h1")?.textContent).toBe("Note B b")
    expect(imported).toBe(1)
  } finally {
    await running.dispose()
    document.body.replaceChildren()
  }
})
