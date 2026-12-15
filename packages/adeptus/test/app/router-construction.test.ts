import { Effect, Layer, Supervisor } from "effect"
import { expect, it } from "vitest"
import { Route, Router } from "../../src"
import * as Navigation from "../../src/navigation"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

// A server makes a router for every request: its pieces are made one after another,
// not each in a fiber of its own (36 fibers before, one per piece of each merge). What
// it starts is its own work: the first screen's decision, the session it follows, what
// listens to the store and the history.
it("makes a router's pieces without a fiber for each", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const page = Route.define({ id: "home", load: () => Effect.never })
      const started: Array<unknown> = []
      const counting: Supervisor.Supervisor = {
        onStart: (fiber) => {
          started.push(fiber)
        },
        onEnd: () => {},
        onBlock: () => {},
        onUnblock: () => {},
      }
      yield* Router.make({ routes: Route.tree([{ path: "/", route: page }]) }).pipe(
        Effect.provideService(Supervisor.Supervisor, counting),
      )
      expect(started.length).toBeLessThanOrEqual(16)
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.merge(layerMemory, headless)),
      Effect.provide(Navigation.layerMemory("https://app.test/")),
    ),
  ))
