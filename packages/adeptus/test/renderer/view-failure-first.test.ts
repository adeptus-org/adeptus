// A navigation held at its origin until its views are had: the first view that cannot
// be had is what `navigate` is told, without waiting for the others.
import { Deferred, Effect, Exit, Fiber, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { TestClock } from "effect/testing"
import { describe, expect, it } from "vitest"
import { Route, Router } from "../../src"
import { ViewUnavailable } from "../../src/core/errors"
import * as Navigation from "../../src/navigation"
import * as Renderer from "../../src/core/Renderer"
import { storeLayer } from "../support/defaults"
import { headless } from "../support/headless"

describe("a held navigation whose page view cannot be had", () => {
  it("fails with it while its layout's view is still on its way", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* Effect.forkScoped(Effect.forever(Effect.andThen(TestClock.adjust("1 millis"), Effect.yieldNow)))
          const layoutView = yield* Deferred.make<void>()
          const home = Route.define({ id: "home", load: () => Effect.succeed("home") })
          const shell = Route.define({ id: "shell", load: () => Effect.succeed("shell") })
          const page = Route.define({ id: "page", load: () => Effect.succeed("page") })
          const renderer: Renderer.RendererShape = {
            show: (_, apply) => apply,
            prepare: (target) =>
              target.state !== "ready" || target.routeIds.includes("home")
                ? Effect.void
                : target.routeIds.includes("page")
                  ? Effect.fail(new ViewUnavailable({ routeId: "page", reason: "its import failed", cause: null }))
                  : Deferred.await(layoutView),
          }
          const memory = yield* Navigation.makeMemory("https://app.test/")
          const router = yield* Router.make({
            routes: Route.tree([
              { path: "/", route: home },
              { path: "/s", layout: shell, children: [{ path: "p", route: page }] },
            ]),
          }).pipe(
            Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)),
            Effect.provide(Renderer.layer(renderer)),
          )
          yield* Effect.sleep("5 millis")
          const going = yield* Effect.forkChild(Effect.exit(router.navigate("/s/p")))
          yield* Effect.sleep("30 millis")
          const told = going.pollUnsafe()
          expect(told).toBeDefined()
          const exit = yield* Fiber.join(going)
          expect(Exit.isFailure(exit) && exit.cause.toString()).toContain("ViewUnavailable")
          yield* Deferred.succeed(layoutView, undefined)
        }),
      ).pipe(
        Effect.provide(
          storeLayer.pipe(
            Layer.provideMerge(KeyValueStore.layerMemory),
            Layer.merge(headless),
            Layer.provideMerge(TestClock.layer()),
          ),
        ),
      ),
    ))
})
