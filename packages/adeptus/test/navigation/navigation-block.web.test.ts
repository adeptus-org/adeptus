// @vitest-environment happy-dom
// `start`'s app holds a blocker until the function it gives back is called, and lets go
// of every one it holds when it is disposed.
import { expect, it } from "vitest"
import * as Navigation from "../../src/navigation"
import { App, Page, start } from "../../src/web"

it("refuses navigations while a blocker is held, and not once it is let go of", async () => {
  const home = Page.define({ path: "/", view: (_, ui) => ui.el("h1", {}, "Home") })
  const notes = Page.define({ path: "/notes", view: (_, ui) => ui.el("h1", {}, "Notes") })
  const app = App.define({ pages: [home, notes] })
  document.body.innerHTML = '<div id="view"></div>'
  const running = await start(app, { root: "#view", navigation: Navigation.layerMemory("https://example.org/") })
  try {
    await expect.poll(() => document.querySelector("h1")?.textContent).toBe("Home")
    const unblock = running.block((attempt) => attempt._tag === "Navigate")
    await expect(running.navigate("/notes")).rejects.toMatchObject({
      _tag: "NavigationAborted",
      href: "/notes",
      reason: "blocked",
    })
    expect(document.querySelector("h1")?.textContent).toBe("Home")
    unblock()
    await expect
      .poll(() =>
        running.navigate("/notes").then(
          () => "committed",
          () => "refused",
        ),
      )
      .toBe("committed")
    expect(document.querySelector("h1")?.textContent).toBe("Notes")
    running.block(() => true)
  } finally {
    await running.dispose()
    document.body.replaceChildren()
  }
})
