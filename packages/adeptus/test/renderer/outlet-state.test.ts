// @vitest-environment happy-dom
// What the outlet has on screen is one value, made anew for each state of the router:
// when a view throws, it is what was on screen by then, and nothing that went stays.
import { Effect, Exit, Layer, Scope } from "effect"
import { expect, it } from "vitest"
import { Route } from "../../src"
import * as Navigation from "../../src/navigation"
import { WebRouter } from "../../src/web"
import type { ViewTools } from "../../src/web"
import { routerOf } from "../support/router"
import * as Caches from "../../src/cache"
import { headless } from "../support/headless"

const built = <A, E>(layer: Layer.Layer<A, E>) =>
  Effect.gen(function* () {
    const scope = yield* Scope.make()
    const context = yield* Layer.buildWithScope(layer, scope)
    return { context, close: Scope.close(scope, Exit.void) }
  })

it("ends the page on screen when a layout's view throws over it", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const home = Route.define({ id: "home", load: () => Effect.succeed("home") })
      const member = Route.define({ id: "member", load: () => Effect.succeed("member") })
      const team = Route.define({ id: "team", load: () => Effect.succeed("team") })
      // Each time the home page is drawn: what it was given, and what its link was told.
      const drawn: Array<{ readonly tools: ViewTools; readonly told: Array<string> }> = []
      const site = WebRouter.define({
        router: routerOf([
          { path: "/", route: home },
          { path: "/team", layout: team, children: [{ path: "member", route: member }] },
        ]),
        pages: {
          home: {
            views: {
              ready: (props) => {
                const told: Array<string> = []
                drawn.push({ tools: props, told })
                props.linkState("/team/member", (state) => told.push(state._tag))
                return document.createElement("p")
              },
            },
          },
          team: {
            views: {
              ready: () => {
                throw new Error("the layout cannot draw")
              },
            },
          },
          member: { views: { ready: () => document.createElement("p") } },
        },
      })
      const app = yield* built(
        Layer.provide(
          WebRouter.layer(site, { root: document.createElement("main") }).pipe(
            Layer.provide(
              WebRouter.platform({ cache: Caches.memory, navigation: Navigation.layerMemory("https://app.test/") }),
            ),
          ),
          headless,
        ),
      )
      const router = yield* site.router.pipe(Effect.provide(app.context))
      yield* Effect.promise(() => expect.poll(() => drawn.length).toBe(1))
      const first = drawn[0]!
      expect(first.tools.signal.aborted).toBe(false)
      // The screen is another's from the moment the outlet starts on it: the page that
      // was there is ended whether or not what replaces it could be drawn.
      yield* Effect.exit(router.navigate("/team/member"))
      expect(first.tools.signal.aborted).toBe(true)
      const before = first.told.length
      yield* Effect.exit(router.navigate("/"))
      expect(first.told.length).toBe(before)
      yield* app.close
    }),
  ))
