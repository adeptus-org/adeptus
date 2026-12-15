// The testing pattern of the docs, for an app made with App.define: its router's
// Layer, over memory navigation, with no pages and no DOM.
import { Effect, Layer, Schema } from "effect"
import { expect, it } from "vitest"
import { Session } from "../../src"
import { layerMemory } from "../../src/navigation"
import { Renderer, Store } from "../../src/advanced"
import { App, Page } from "../../src/web"

const trail = Page.define({
  path: "/trails/:name",
  params: { name: Schema.String },
  load: ({ params }) => Effect.succeed(params.name.toUpperCase()),
  view: (page, ui) => ui.el("h1", {}, page.data),
})
const home = Page.define({ path: "/", view: (_, ui) => ui.el("h1", {}, "Home") })
const app = App.define({ pages: [home, trail] })

it("an App.define app's router has a Layer of its own, for tests that navigate in memory", async () => {
  const services = app.router.layer.pipe(
    Layer.provide(Layer.mergeAll(layerMemory("https://app.test/"), Session.anonymous, Store.none, Renderer.headless)),
  )
  const screen = await Effect.runPromise(
    Effect.gen(function* () {
      const router = yield* app.router
      yield* router.navigate(app.href(trail, { name: "calima" }))
      return (yield* router.state).screen
    }).pipe(Effect.provide(services)),
  )
  expect(screen._tag).toBe("Ready")
  expect(screen._tag === "Ready" && screen.href).toBe("/trails/calima")
  expect(screen._tag === "Ready" && screen.data).toBe("CALIMA")
})
