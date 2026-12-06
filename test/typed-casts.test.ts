import { Effect, Exit, Layer } from "effect"
import { expect, it } from "vitest"
import { Route, Router } from "../src/router"
import { Navigation, Store } from "../src/router/advanced"

// `act(route, intent)` is typed by that route's action. With the same intent on a
// layout and on its page, the layout's must be the one that runs.
it("acts with the named route's action when its page has one of the same name", () =>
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
    const memory = yield* Navigation.makeMemory("https://app.test/shell/page")
    const router = yield* Router.make({ routes: [shell] }).pipe(
      Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)),
    )
    const fromLayout = yield* Effect.exit(router.act(shell, "save", page.href()))
    const typed: Exit.Exit<string, unknown> = fromLayout
    expect(typed).toEqual(Exit.succeed("layout"))
    const fromPage = yield* Effect.exit(router.act(page, "save", page.href()))
    const typedPage: Exit.Exit<number, unknown> = fromPage
    expect(typedPage).toEqual(Exit.succeed(42))
  }).pipe(Effect.scoped, Effect.provide(Store.layerMemory))))
