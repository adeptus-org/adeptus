// @vitest-environment happy-dom
// A server's render carries its journal's events in the page, each encoded: a journal
// the framework makes reads them as the server's when the page hydrates, and one that
// cannot read them (no `shipped`) is told none of them.
import { Effect, Layer } from "effect"
import { afterEach, expect, it } from "vitest"
import { Journal } from "../../src"
import * as Navigation from "../../src/navigation"
import { ServerRouter } from "../../src/server"
import { App, Page, start } from "../../src/web"
import { headless } from "../support/headless"
import { DocumentShell, served } from "../support/served"

const home = Page.define({ path: "/", view: (_, ui) => ui.el("h1", {}, "Home") })
const app = App.define({ pages: [home] })
const origin = "https://journal.test/"
const shell = DocumentShell.layer(
  '<html><body><main id="view"><!--router-view--></main><!--router-tail--></body></html>',
)
const render = served(ServerRouter.handler(app, { includeJournal: true }), shell)

afterEach(() => {
  document.body.replaceChildren()
})

const hydrate = async (journal: Journal.RouterJournal) => {
  const response = await Effect.runPromise(Effect.provide(render(new Request(origin)), headless))
  document.body.innerHTML = new DOMParser().parseFromString(await response.text(), "text/html").body.innerHTML
  return start(app, {
    root: "#view",
    hydrate: true,
    navigation: Navigation.layerMemory(origin),
    devtools: Layer.succeed(Journal.RouterJournal, journal),
  })
}

it("tells a kept journal the server's events on hydration", async () => {
  const kept = Effect.runSync(Journal.make())
  const running = await hydrate(kept)
  try {
    const server = Effect.runSync(kept.events).filter((event) => event.origin === "server")
    expect(server).toContainEqual(expect.objectContaining({ _tag: "NavigationEnded", screen: "Ready" }))
  } finally {
    await running.dispose()
  }
})

it("tells a journal that cannot read them none of the server's events", async () => {
  const events: Array<Journal.RouterEvent> = []
  const running = await hydrate({ enabled: true, record: (event) => void events.push(event) })
  try {
    expect(events.length).toBeGreaterThan(0)
    expect(events.filter((event) => event.origin === "server")).toEqual([])
  } finally {
    await running.dispose()
  }
})
