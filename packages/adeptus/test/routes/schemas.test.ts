import { Effect, Layer, Schema } from "effect"
import { expect, it } from "vitest"
import { Route, Router, RouterState, Screen } from "../../src"
import * as Navigation from "../../src/navigation"
import { valueQuery } from "../support/value-query"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

class Missing extends Schema.TaggedError<Missing>()("Missing", {}) {}

it("publishes states its own schemas accept, through every kind of screen", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const count = valueQuery("test/schemas/count", Schema.Number, Effect.succeed(1))
      const home = Route.define({
        id: "home",
        load: () => Effect.succeed({ title: "home" }),
        resources: () => ({ count: Route.query(count.query, {}) }),
        actions: ({ action }) => ({ save: action({ run: () => Effect.succeed(1) }) }),
      })
      const broken = Route.define({ id: "broken", load: () => Effect.fail(new Missing()), onLoadError: "destination" })
      const item = Route.define({
        id: "item",
        params: Schema.Struct({ n: Schema.FiniteFromString }),
        load: () => Effect.succeed(1),
      })
      const router = yield* Router.make({
        routes: Route.tree([
          { path: "/", route: home },
          { path: "/broken", route: broken },
          { path: "/items/:n", route: item },
        ]),
      }).pipe(Effect.provide(count.layer))
      const states: Array<unknown> = []
      router.subscribe((state) => states.push(state))
      yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Ready"))
      const form = new FormData()
      form.set("intent", "save")
      yield* router.submit("/", form, { button: true })
      yield* router.navigate("/broken")
      yield* router.navigate("/items/x")
      yield* router.navigate("/nowhere")
      const tags = new Set(states.map((state) => (state as { screen: { _tag: string } }).screen._tag))
      expect([...tags]).toEqual(expect.arrayContaining(["Loading", "Failed", "Invalid", "Ready"]))
      for (const state of states) expect(Schema.is(RouterState)(state)).toBe(true)
      expect(
        Schema.is(Screen)({ _tag: "NotFound", screenId: 1, href: "/x", routeId: null, error: "not an error" }),
      ).toBe(false)
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.merge(layerMemory, headless)),
      Effect.provide(Navigation.layerMemory("https://app.test/")),
    ),
  ))
