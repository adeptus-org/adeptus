// @vitest-environment happy-dom
// A layout drawn without its view is replaced.
import { Effect, Layer, Scope, Exit } from "effect"
import { expect, it } from "vitest"
import { Route } from "../../src"
import * as Navigation from "../../src/navigation"
import { Page, WebRouter } from "../../src/web"
import type { Draw } from "../../src/web"
import { routerOf, wholeRouter } from "../support/router"
import * as Caches from "../../src/cache"
import { headless } from "../support/headless"

it("draws a layout's view on a reload once its module loads, though route and key are the same", () =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const child = Route.define({ id: "members", load: () => Effect.succeed("members") })
        const team = Route.define({ id: "team", load: () => Effect.succeed("team") })
        let works = false
        const frame: Draw<Page.Props<typeof team, "ready">> = (props) => {
          const element = document.createElement("section")
          element.className = "team"
          element.textContent = props.data
          const outlet = document.createElement("div")
          outlet.dataset.routerOutlet = ""
          element.append(outlet)
          return element
        }
        const site = WebRouter.define({
          router: routerOf([{ path: "/team", layout: team, children: [{ path: "members", route: child }] }]),
          pages: {
            team: {
              views: {
                ready: Page.lazy(() => (works ? Promise.resolve(frame) : Promise.reject(new Error("offline")))),
              },
            },
            members: { views: { ready: (props) => document.createTextNode(props.data) } },
          },
        })
        const host = document.createElement("main")
        const scope = yield* Scope.make()
        const context = yield* Layer.buildWithScope(
          WebRouter.layer(site, { root: host }).pipe(
            Layer.provide(
              WebRouter.platform({
                cache: Caches.memory,
                navigation: Navigation.layerMemory("https://app.test/team/members"),
              }),
            ),
          ),
          scope,
        )
        const router = yield* Effect.provide(wholeRouter(site.router), context)
        yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Ready"))
        expect(host.querySelector(".team")).toBeNull()
        works = true
        yield* router.reload
        yield* Effect.promise(() => expect.poll(() => host.querySelector(".team")?.textContent).toBe("teammembers"))
        yield* Scope.close(scope, Exit.void)
      }),
      headless,
    ),
  ))

it("a first screen waits for its page's view though a layout's import failed first, and draws the page", () =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const child = Route.define({ id: "members", load: () => Effect.succeed("members") })
        const team = Route.define({ id: "team", load: () => Effect.succeed("team") })
        const page: Draw<Page.Props<typeof child, "ready">> = (props) => document.createTextNode(`page ${props.data}`)
        const site = WebRouter.define({
          router: routerOf([{ path: "/team", layout: team, children: [{ path: "members", route: child }] }]),
          pages: {
            // The layout's import fails at once; the page's comes later.
            team: { views: { ready: Page.lazy(() => Promise.reject(new Error("offline"))) } },
            members: {
              views: {
                ready: Page.lazy(() => new Promise<typeof page>((resolve) => setTimeout(() => resolve(page), 30))),
              },
            },
          },
        })
        const host = document.createElement("main")
        const scope = yield* Scope.make()
        const context = yield* Layer.buildWithScope(
          WebRouter.layer(site, { root: host }).pipe(
            Layer.provide(
              WebRouter.platform({
                cache: Caches.memory,
                navigation: Navigation.layerMemory("https://app.test/team/members"),
              }),
            ),
          ),
          scope,
        )
        const router = yield* Effect.provide(wholeRouter(site.router), context)
        yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Ready"))
        // Ready means the page's view is here: drawn, the layout standing aside.
        expect(host.textContent).toBe("page members")
        yield* Scope.close(scope, Exit.void)
      }),
      headless,
    ),
  ))
