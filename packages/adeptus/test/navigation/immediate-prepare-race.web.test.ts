// @vitest-environment happy-dom
// The same race, drawn: what the document shows, in order.
import { Effect, Exit, Layer, Schema, Scope } from "effect"
import { expect, it } from "vitest"
import { Route } from "../../src"
import type { AnyRoute, RouterService } from "../../src"
import * as Navigation from "../../src/navigation"
import { Page, WebRouter } from "../../src/web"
import type { Draw } from "../../src/web"
import { routerOf, wholeRouter } from "../support/router"
import * as Caches from "../../src/cache"
import { headless } from "../support/headless"

class Boom extends Schema.TaggedError<Boom>()("Boom", {}) {}
const text = (value: string) => document.createTextNode(value)

it("immediate: lazy ready view loads (5ms) before the data fails (50ms)", () =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const home = Route.define({ id: "home", load: () => Effect.succeed("home") })
        const feed = Route.define({
          id: "feed",
          load: () => Effect.andThen(Effect.sleep("50 millis"), Effect.fail(new Boom())),
          commit: "immediate",
        })
        const ready: Draw<Page.Props<typeof feed, "ready">> = () => text("READY")
        const pages = {
          home: { views: { ready: () => text("HOME") } },
          feed: {
            views: {
              ready: Page.lazy(() => new Promise((resolve) => setTimeout(() => resolve(ready), 5))),
              loading: () => text("LOADING"),
              error: () => text("ERROR"),
            },
          },
        }
        const host = document.createElement("main")
        const memory = yield* Navigation.makeMemory("https://app.test/")
        const scope = yield* Scope.make()
        const site = WebRouter.define({
          router: routerOf([
            { path: "/", route: home },
            { path: "/feed", route: feed },
          ]),
          pages: pages as never,
        })
        const context = yield* Layer.buildWithScope(
          WebRouter.layer(site, { root: host }).pipe(
            Layer.provide(
              WebRouter.platform({
                cache: Caches.memory,
                navigation: Layer.succeed(Navigation.Navigation, memory.backend),
              }),
            ),
          ),
          scope,
        )
        const router = (yield* Effect.provide(wholeRouter(site.router), context)) as RouterService<AnyRoute>
        yield* Effect.promise(() => expect.poll(() => host.textContent).toBe("HOME"))
        const seen: Array<string> = []
        const record = () => {
          if (seen.at(-1) !== host.textContent) seen.push(host.textContent ?? "")
        }
        new MutationObserver(record).observe(host, { subtree: true, childList: true, characterData: true })
        const screens: Array<string> = []
        router.subscribe((state) => {
          if (screens.at(-1) !== state.screen._tag) screens.push(state.screen._tag)
        })
        yield* router.navigate("/feed")
        yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Failed"))
        yield* Effect.sleep("20 millis")
        record()
        expect(seen).toEqual(["LOADING", "ERROR"])
        yield* Scope.close(scope, Exit.void)
      }),
      headless,
    ),
  ))
