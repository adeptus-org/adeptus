// @vitest-environment happy-dom
import { Deferred, Effect, Fiber, Layer, Schema } from "effect"
import { expect, it } from "vitest"
import { Route } from "../src/router"
import { Navigation, Store } from "../src/router/advanced"
import { Page, WebRouter } from "../src/router/web"
import type { SubmitStatus } from "../src/router/web"

class Refused extends Schema.TaggedError<Refused>()("Refused", {}) {}

// The web: the element that sent an action says how it goes, by itself.

it("marks the button that sent an action, and only it, while it runs and when it fails", () =>
  Effect.runPromise(Effect.gen(function*() {
    const gate = yield* Deferred.make<void>()
    const item = Route.define("/item", {
      id: "item",
      load: () => Effect.succeed("item"),
      actions: ({ action }) => ({
        favorite: action({ run: () => Effect.andThen(Deferred.await(gate), Effect.fail(new Refused())) }),
      }),
    })
    const told: Array<SubmitStatus["status"]> = []
    let heart!: Element
    let toggle!: Element
    const pages = [Page.of(item, {
      views: {
        ready: (props) => {
          const form = document.createElement("form")
          heart = document.createElement("button")
          toggle = document.createElement("button")
          form.append(heart, toggle)
          props.submitState(heart, (state) => told.push(state.status))
          return form
        },
      },
    })]
    const host = document.createElement("main")
    const memory = yield* Navigation.makeMemory("https://app.test/item")
    const context = yield* Layer.build(WebRouter.layer({
      routes: [item],
      pages,
      root: host,
      storage: "memory",
      navigation: Layer.succeed(Navigation.Navigation, memory.backend),
    }))
    const router = yield* Effect.provide(WebRouter.typed([item]), context)
    yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Ready"))
    const data = new FormData()
    data.set("intent", "favorite")
    const sent = yield* Effect.forkChild(Effect.exit(router.submit("/item", data, heart)))
    yield* Effect.promise(() => expect.poll(() => heart.getAttribute("data-router-action")).toBe("pending"))
    expect(heart.getAttribute("aria-busy")).toBe("true")
    expect(toggle.hasAttribute("data-router-action")).toBe(false)
    yield* Deferred.succeed(gate, undefined)
    yield* Fiber.join(sent)
    expect(heart.getAttribute("data-router-action")).toBe("failed")
    expect(heart.hasAttribute("aria-busy")).toBe(false)
    expect(told).toEqual(["idle", "pending", "error"])
  }).pipe(Effect.scoped, Effect.provide(Store.layerMemory))))
