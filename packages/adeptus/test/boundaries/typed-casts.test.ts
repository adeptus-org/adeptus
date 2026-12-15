import { Effect, Exit, Layer } from "effect"
import { expect, it } from "vitest"
import { InvalidRoutes, Route, Router } from "../../src"
import type { AnyRoute, RouteTree } from "../../src"
import * as Navigation from "../../src/navigation"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

const make = <Rt extends AnyRoute, Services>(routes: RouteTree<Rt, Services>, at: string) =>
  Effect.gen(function* () {
    const memory = yield* Navigation.makeMemory(at)
    return yield* Router.make({ routes }).pipe(Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)))
  })

// An intent names one action on a branch: a form names no route, and an action's state
// is told by address and intent. A layout and a route under it with one intent would
// share both, so the router is not built.
it("refuses an intent declared by a layout and by a route under it", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const page = Route.define({
        id: "page",
        load: () => Effect.succeed(0),
        actions: ({ action }) => ({ save: action({ run: () => Effect.succeed(42) }) }),
      })
      const shell = Route.define({
        id: "shell",
        load: () => Effect.succeed(0),
        actions: ({ action }) => ({ save: action({ run: () => Effect.succeed("layout") }) }),
      })
      const exit = yield* Effect.exit(
        make(
          Route.tree([{ path: "/shell", layout: shell, children: [{ path: "page", route: page }] }]),
          "https://app.test/shell/page",
        ),
      )
      const failure =
        Exit.isFailure(exit) && exit.cause.reasons[0]?._tag === "Fail" ? exit.cause.reasons[0].error : null
      expect(failure).toBeInstanceOf(InvalidRoutes)
      expect(failure).toMatchObject({ intents: [{ intent: "save", routeIds: ["shell", "page"] }] })
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerMemory, headless))),
  ))

it("builds with one intent on two pages of a layout, and acts with a layout's own from its page's address", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const one = Route.define({
        id: "one",
        load: () => Effect.succeed(0),
        actions: ({ action }) => ({ save: action({ run: () => Effect.succeed(1) }) }),
      })
      const two = Route.define({
        id: "two",
        load: () => Effect.succeed(0),
        actions: ({ action }) => ({ save: action({ run: () => Effect.succeed(2) }) }),
      })
      const shell = Route.define({
        id: "shell",
        load: () => Effect.succeed(0),
        actions: ({ action }) => ({ rename: action({ run: () => Effect.succeed("layout") }) }),
      })
      const router = yield* make(
        Route.tree([
          {
            path: "/shell",
            layout: shell,
            children: [
              { path: "one", route: one },
              { path: "two", route: two },
            ],
          },
        ]),
        "https://app.test/shell/one",
      )
      const fromLayout: string = yield* router.act(shell, "rename", router.tree.href(one))
      expect(fromLayout).toBe("layout")
      const fromPage: number = yield* router.act(two, "save", router.tree.href(two))
      expect(fromPage).toBe(2)
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerMemory, headless))),
  ))
