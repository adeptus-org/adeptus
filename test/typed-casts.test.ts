import { Effect, Exit, Layer } from "effect"
import { expect, it } from "vitest"
import { InvalidRoutes, Route, Router } from "../src/router"
import type { AnyRoute } from "../src/router"
import { Navigation, Store } from "../src/router/advanced"

const make = <Rt extends AnyRoute>(routes: ReadonlyArray<Rt>, at: string) =>
  Effect.gen(function*() {
    const memory = yield* Navigation.makeMemory(at)
    return yield* Router.make({ routes }).pipe(Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)))
  })

// An intent names one action on a branch: a form names no route, and an action's state
// is told by address and intent. A layout and a route under it with one intent would
// share both, so the router is not built.
it("refuses an intent declared by a layout and by a route under it", () =>
  Effect.runPromise(Effect.gen(function*() {
    const page = Route.define("/shell/page", {
      id: "page",
      load: () => Effect.succeed(0),
      actions: ({ action }) => ({ save: action({ run: () => Effect.succeed(42) }) }),
    })
    const shell = Route.define("/shell", {
      id: "shell",
      load: () => Effect.succeed(0),
      children: [page],
      actions: ({ action }) => ({ save: action({ run: () => Effect.succeed("layout") }) }),
    })
    const exit = yield* Effect.exit(make([shell], "https://app.test/shell/page"))
    const failure = Exit.isFailure(exit) && exit.cause.reasons[0]?._tag === "Fail" ? exit.cause.reasons[0].error : null
    expect(failure).toBeInstanceOf(InvalidRoutes)
    expect(failure).toMatchObject({ intents: [{ intent: "save", routeIds: ["shell", "page"] }] })
  }).pipe(Effect.scoped, Effect.provide(Store.layerMemory))))

it("builds with one intent on two pages of a layout, and acts with a layout's own from its page's address", () =>
  Effect.runPromise(Effect.gen(function*() {
    const one = Route.define("/shell/one", {
      id: "one",
      load: () => Effect.succeed(0),
      actions: ({ action }) => ({ save: action({ run: () => Effect.succeed(1) }) }),
    })
    const two = Route.define("/shell/two", {
      id: "two",
      load: () => Effect.succeed(0),
      actions: ({ action }) => ({ save: action({ run: () => Effect.succeed(2) }) }),
    })
    const shell = Route.define("/shell", {
      id: "shell",
      load: () => Effect.succeed(0),
      children: [one, two],
      actions: ({ action }) => ({ rename: action({ run: () => Effect.succeed("layout") }) }),
    })
    const router = yield* make([shell], "https://app.test/shell/one")
    const fromLayout: string = yield* router.act(shell, "rename", one.href())
    expect(fromLayout).toBe("layout")
    const fromPage: number = yield* router.act(two, "save", two.href())
    expect(fromPage).toBe(2)
  }).pipe(Effect.scoped, Effect.provide(Store.layerMemory))))
