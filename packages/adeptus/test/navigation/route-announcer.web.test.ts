// @vitest-environment happy-dom
// The outlet tells assistive technology of navigations: the screen a navigation drew
// by its title, and a navigation that failed where it started, as an alert.
import { Effect, Schema } from "effect"
import { expect, it } from "vitest"
import * as Navigation from "../../src/navigation"
import { App, Page, start } from "../../src/web"

class Missing extends Schema.TaggedError<Missing>()("Missing", {}) {}

it("announces the screen drawn, and an alert when a navigation fails where it started", async () => {
  const home = Page.define({ path: "/", view: (_, ui) => ui.el("h1", {}, "Home") })
  const about = Page.define({
    path: "/about",
    head: () => ({ title: "About us" }),
    view: (_, ui) => ui.el("h1", {}, "About us"),
  })
  const broken = Page.define({
    path: "/broken",
    head: () => ({ title: "Unavailable" }),
    ssr: true,
    load: {
      success: Schema.String,
      error: Missing,
      run: (): Effect.Effect<string, Missing> => Effect.fail(new Missing()),
    },
    view: (page, ui) => ui.el("h1", {}, page.data),
  })
  const app = App.define({ pages: [home, about, broken] })
  document.body.innerHTML = '<div id="view"></div>'
  const running = await start(app, { root: "#view", navigation: Navigation.layerMemory("https://example.org/") })
  const polite = () => document.querySelector('[data-router-announcer][aria-live="polite"]')?.textContent
  const alert = () => document.querySelector('[data-router-announcer][role="alert"]')?.textContent
  try {
    await expect.poll(() => document.querySelector("h1")?.textContent).toBe("Home")
    // The first screen is the browser's to announce.
    expect(polite()).toBeUndefined()
    await running.navigate("/about")
    await expect.poll(polite).toBe("About us")
    await running.navigate("/broken").catch(() => undefined)
    await expect.poll(alert).toBe("Could not open /broken")
    expect(document.title).toBe("About us")
    expect(document.querySelector("h1")?.textContent).toBe("About us")
  } finally {
    await running.dispose()
    document.body.replaceChildren()
  }
  expect(document.querySelector("[data-router-announcer]")).toBeNull()
})
