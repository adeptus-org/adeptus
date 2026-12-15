// `router.navigate` enters the history as `auto` by default: to the address the history
// is at, it takes the current entry's place instead of pushing a copy of it. Something
// that is no address fails as such.
import { Context, Effect, Layer, Schema } from "effect"
import { expect, it } from "vitest"
import { Route, Router, Session } from "../../src"
import { Renderer, Store } from "../../src/advanced"
import * as Navigation from "../../src/navigation"

const home = Route.define({ id: "home", dataSchema: Schema.String, load: () => Effect.succeed("home") })
const other = Route.define({ id: "other", dataSchema: Schema.String, load: () => Effect.succeed("other") })
const tree = Route.tree([
  { path: "/", route: home },
  { path: "/other", route: other },
])
class App extends Router.Service<App>()("test/navigate-history", tree) {}

it("navigating to the address on display replaces its entry, and another pushes one", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const memory = yield* Navigation.makeMemory("https://app.test/")
      const built = yield* Layer.build(
        App.layer.pipe(
          Layer.provide(
            Layer.mergeAll(
              Layer.succeed(Navigation.Navigation, memory.backend),
              Session.anonymous,
              Store.none,
              Renderer.headless,
            ),
          ),
        ),
      )
      const router = Context.get(built, App)
      yield* router.navigate("/")
      expect(memory.entries()).toEqual(["/"])
      yield* router.navigate("/other")
      yield* router.navigate("/other")
      expect(memory.entries()).toEqual(["/", "/other"])
      yield* router.navigate("/other", { history: "push" })
      expect(memory.entries()).toEqual(["/", "/other", "/other"])
      const invalid = yield* Effect.flip(router.navigate("http://[bad"))
      expect(invalid._tag).toBe("InvalidHref")
      expect(invalid.message).toContain("http://[bad")
    }).pipe(Effect.scoped),
  ))
