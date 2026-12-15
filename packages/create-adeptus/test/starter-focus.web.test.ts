// @vitest-environment happy-dom
// After a navigation the starter moves focus to the new page's heading, so a
// keyboard or screen reader user lands on what changed instead of the body.
import * as Navigation from "@adeptus/core/navigation"
import { start } from "@adeptus/core/web"
import { afterEach, expect, it } from "vitest"
import { app } from "../templates/src/app"

afterEach(() => {
  document.body.innerHTML = ""
})

it("focuses the heading of each page it navigates to", async () => {
  document.body.innerHTML = '<main id="view" tabindex="-1"></main>'
  const running = await start(app, { root: "#view", navigation: Navigation.layerMemory("https://trails.test/") })
  try {
    await expect.poll(() => document.querySelector("h1")?.textContent).toBe("Trail notes")
    await running.navigate("/trails/Dapa")
    await expect.poll(() => document.activeElement?.textContent).toBe("Notes for Dapa")
    expect(document.activeElement?.tagName).toBe("H1")
    await running.navigate("/")
    await expect.poll(() => document.activeElement?.textContent).toBe("Trail notes")
  } finally {
    await running.dispose()
  }
})
