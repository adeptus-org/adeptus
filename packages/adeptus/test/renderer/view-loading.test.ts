// @vitest-environment happy-dom
// What the views need, and when it is told.
import { Deferred, Effect, Exit, Fiber, Layer, Schema, Scope } from "effect"
import { expect, it } from "vitest"
import { Route, Router, ViewUnavailable } from "../../src"
import { Renderer } from "../../src/advanced"
import * as Navigation from "../../src/navigation"
import { Page, WebRouter } from "../../src/web"
import { routerOf } from "../support/router"
import * as Caches from "../../src/cache"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

it("fails a when-ready navigation at its origin as soon as its views fail, without waiting for its data", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const release = yield* Deferred.make<void>()
      const home = Route.define({ id: "home", load: () => Effect.succeed("home") })
      const slow = Route.define({ id: "slow", load: () => Effect.as(Deferred.await(release), "slow") })
      // A renderer whose views for /slow cannot be had.
      const renderer = Renderer.layer({
        show: (_, apply) => apply,
        prepare: (target) =>
          target.routeIds.includes("slow")
            ? Effect.fail(new ViewUnavailable({ routeId: "slow", reason: "offline" }))
            : Effect.void,
      })
      const router = yield* Router.make({
        routes: Route.tree([
          { path: "/", route: home },
          { path: "/slow", route: slow },
        ]),
      }).pipe(Effect.provide(renderer))
      yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Ready"))
      const going = yield* Effect.forkChild(Effect.exit(router.navigate("/slow")))
      const told = yield* Fiber.join(going).pipe(Effect.timeoutOption("200 millis"))
      expect(told._tag).toBe("Some")
      const exit = told._tag === "Some" ? told.value : null
      expect(
        exit && Exit.isFailure(exit) && exit.cause.reasons[0]?._tag === "Fail" && exit.cause.reasons[0].error._tag,
      ).toBe("ViewUnavailable")
      expect(router.link(router.snapshot(), "/slow")._tag).toBe("Failed")
      yield* Deferred.succeed(release, undefined)
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.merge(layerMemory, headless)),
      Effect.provide(Navigation.layerMemory("https://app.test/")),
    ),
  ))

it("loads a route's lazy error view before it draws the address that does not decode", () =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        let imports = 0
        const item = Route.define({
          id: "item",
          params: Schema.Struct({ n: Schema.FiniteFromString }),
          load: () => Effect.succeed(1),
        })
        const site = WebRouter.define({
          router: routerOf([{ path: "/items/:n", route: item }]),
          pages: {
            item: {
              views: {
                ready: () => document.createTextNode("item"),
                error: Page.lazy(() => {
                  imports++
                  return Promise.resolve(() => document.createTextNode("the item's own error"))
                }),
              },
            },
          },
        })
        const host = document.createElement("main")
        const scope = yield* Scope.make()
        yield* Layer.buildWithScope(
          WebRouter.layer(site, { root: host }).pipe(
            Layer.provide(
              WebRouter.platform({
                cache: Caches.memory,
                navigation: Navigation.layerMemory("https://app.test/items/x"),
              }),
            ),
          ),
          scope,
        )
        yield* Effect.promise(() => expect.poll(() => host.textContent).toBe("the item's own error"))
        expect(imports).toBe(1)
        yield* Scope.close(scope, Exit.void)
      }),
      headless,
    ),
  ))
