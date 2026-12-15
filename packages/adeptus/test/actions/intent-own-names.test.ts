import { Effect, Layer, Result } from "effect"
import { KeyValueStore } from "effect/persistence"
import { expect, it } from "vitest"
import { Route, Router } from "../../src"
import * as Navigation from "../../src/navigation"
import { storeLayer } from "../support/defaults"
import { headless } from "../support/headless"

// An intent is a name the page's form sends: whatever it says. Only an action the
// route declared answers to it, never a name every object has (`toString`,
// `constructor`), which is no action of anybody's.
it("an intent that only names something every object has is no route's action", () => {
  const page = Route.define({
    id: "page",
    load: () => Effect.succeed("data"),
    actions: ({ action }) => ({ save: action({ run: () => Effect.succeed("saved") }) }),
  })
  const program = Effect.gen(function* () {
    const memory = yield* Navigation.makeMemory("https://app.test/")
    const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: page }]) }).pipe(
      Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)),
    )
    yield* router.firstScreen
    const send = (intent: string) => {
      const form = new FormData()
      form.set("intent", intent)
      return Effect.result(router.submit("/", form))
    }
    for (const name of ["toString", "constructor", "hasOwnProperty"]) {
      const sent = yield* send(name)
      expect(Result.isFailure(sent) && sent.failure._tag).toBe("RouteNotFound")
      expect(router.snapshot().actions).toEqual({})
    }
    expect(yield* send("save")).toEqual(Result.succeed("saved"))
  })
  return Effect.runPromise(
    Effect.provide(
      Effect.scoped(Effect.provide(program, storeLayer.pipe(Layer.provideMerge(KeyValueStore.layerMemory)))),
      headless,
    ),
  )
})

it("an action named as something every object has is shared with no layout", () => {
  const page = Route.define({
    id: "page",
    load: () => Effect.void,
    actions: ({ action }) => ({ toString: action({ run: () => Effect.succeed("said") }) }),
  })
  const layout = Route.define({ id: "layout", load: () => Effect.void })
  const program = Effect.gen(function* () {
    const memory = yield* Navigation.makeMemory("https://app.test/page")
    const router = yield* Router.make({
      routes: Route.tree([{ path: "/", layout: layout, children: [{ path: "page", route: page }] }]),
    }).pipe(Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)))
    yield* router.firstScreen
    expect(yield* router.act(page, "toString", "/page")).toBe("said")
  })
  return Effect.runPromise(
    Effect.provide(
      Effect.scoped(Effect.provide(program, storeLayer.pipe(Layer.provideMerge(KeyValueStore.layerMemory)))),
      headless,
    ),
  )
})
