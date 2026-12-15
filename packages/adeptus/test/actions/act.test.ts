import { Effect, Exit, Layer, Schema } from "effect"
import { expect, it } from "vitest"
import { Route, Router } from "../../src"
import * as Navigation from "../../src/navigation"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

class Refused extends Schema.TaggedError<Refused>()("Refused", { reason: Schema.String }) {}

it("runs a route's action by its name, typed by what it gives and fails with", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      let count = 0
      const counter = Route.define({
        id: "counter",
        params: Schema.Struct({ n: Schema.FiniteFromString }),
        load: () => Effect.sync(() => count),
        actions: ({ action }) => ({
          add: action({
            input: Schema.Struct({ by: Schema.FiniteFromString }),
            run: ({ input, params }) =>
              input.by > 10
                ? Effect.fail(new Refused({ reason: "too much" }))
                : Effect.sync(() => (count += input.by * params.n)),
          }),
        }),
      })
      const other = Route.define({ id: "other", load: () => Effect.succeed(0) })
      const memory = yield* Navigation.makeMemory("https://app.test/counter/2")
      const router = yield* Router.make({
        routes: Route.tree([
          { path: "/counter/:n", route: counter },
          { path: "/other", route: other },
        ]),
      }).pipe(Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)))

      const total: number = yield* router.act(counter, "add", router.tree.href(counter, { n: 2 }), { by: "3" })
      expect(total).toBe(6)

      const refused = yield* Effect.exit(router.act(counter, "add", router.tree.href(counter, { n: 2 }), { by: "11" }))
      expect(
        Exit.isFailure(refused) && refused.cause.reasons[0]?._tag === "Fail" && refused.cause.reasons[0].error,
      ).toMatchObject({ _tag: "ActionFailed", error: { _tag: "Refused", reason: "too much" } })

      // An address that is not the route's: not found, and nothing runs.
      const elsewhere = yield* Effect.exit(router.act(counter, "add", router.tree.href(other), { by: "1" }))
      expect(
        Exit.isFailure(elsewhere) &&
          elsewhere.cause.reasons[0]?._tag === "Fail" &&
          elsewhere.cause.reasons[0].error._tag,
      ).toBe("RouteNotFound")
      expect(count).toBe(6)
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerMemory, headless))),
  ))
