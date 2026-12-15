// @vitest-environment happy-dom
import { Effect, Exit, Layer, Scope } from "effect"
import { expect, it } from "vitest"
import { LinkStatus, Route } from "../../src"
import type { AnyRoute, RouterService } from "../../src"
import * as Navigation from "../../src/navigation"
import { Page, WebRouter } from "../../src/web"
import type { Definition, Draw } from "../../src/web"
import { routerOf, wholeRouter } from "../support/router"
import * as Caches from "../../src/cache"
import { headless } from "../support/headless"

const text = (value: string) => document.createTextNode(value)

/** A module that fails to load until it is told to work, counting its loads. */
const flakyModule = <V>(view: V) => {
  const module = { works: false, loads: 0 }
  const load = () => {
    module.loads++
    return module.works
      ? Promise.resolve(view)
      : Promise.reject(new Error("Failed to fetch dynamically imported module"))
  }
  return { module, load }
}

/** Builds the app's router over a history in memory, drawn into `host`. */
const mount = <Routes extends AnyRoute, Services, Reads, Layouts extends AnyRoute, Self>(
  app: Definition<Routes, Services, Reads, never, Layouts, Self>,
  start: string,
) =>
  Effect.gen(function* () {
    const host = document.createElement("main")
    const memory = yield* Navigation.makeMemory(`https://app.test${start}`)
    const scope = yield* Scope.make()
    const context = yield* Layer.buildWithScope(
      WebRouter.layer(app, { root: host }).pipe(
        Layer.provide(
          WebRouter.platform({
            cache: Caches.memory,
            navigation: Layer.succeed(Navigation.Navigation, memory.backend),
          }),
        ),
      ),
      scope,
    )
    const router: RouterService<AnyRoute> = yield* Effect.provide(wholeRouter(app.router), context)
    yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Ready"))
    return { host, memory, router, close: Scope.close(scope, Exit.void) }
  })

it("keeps a when-ready navigation at its origin when its view's module fails, and retries with the data still fresh", () =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        let targetLoads = 0
        const home = Route.define({ id: "home", load: () => Effect.succeed("home") })
        const target = Route.define({
          id: "target",
          load: () => Effect.sync(() => ++targetLoads).pipe(Effect.as("target")),
          staleTime: "1 minute",
        })
        const lazy = flakyModule<Draw<Page.Props<typeof target, "ready">>>((props) => text(`ready ${props.data}`))

        // The origin draws a link and what its navigation says, with a retry.
        const homeView: Page.View<typeof home> = (props) => {
          const box = document.createElement("div")
          const status = document.createElement("p")
          status.className = "status"
          const retry = document.createElement("button")
          retry.className = "retry"
          retry.addEventListener("click", () => props.navigate("/target", { key: "card" }))
          box.append(text(`ready ${props.data}`), status, retry)
          props.linkState(
            "/target",
            (state) => {
              status.textContent = LinkStatus.match(state, {
                Idle: () => "idle",
                Loading: () => "loading",
                Failed: ({ message }) => `error: ${message}`,
              })
              retry.hidden = !LinkStatus.guards.Failed(state)
            },
            { key: "card" },
          )
          return box
        }
        const app = WebRouter.define({
          router: routerOf([
            { path: "/", route: home },
            { path: "/target", route: target },
          ]),
          pages: { home: { views: { ready: homeView } }, target: { views: { ready: Page.lazy(lazy.load) } } },
        })
        const { close, host, memory, router } = yield* mount(app, "/")

        // 1. From the origin, a when-ready route: its loader succeeds, its module fails.
        const first = yield* Effect.exit(router.navigate("/target", { key: "card" }))
        expect(
          Exit.isFailure(first) && first.cause.reasons[0]?._tag === "Fail" && first.cause.reasons[0].error._tag,
        ).toBe("ViewUnavailable")
        expect(targetLoads).toBe(1)
        expect(lazy.module.loads).toBe(1)
        // The URL and the screen are the origin's, and the history did not grow.
        expect(memory.entries()).toEqual(["/"])
        expect(router.snapshot().screen.routeId).toBe("home")
        expect(host.textContent).toContain("ready home")
        // The link says why, and offers to try again.
        expect(router.link(router.snapshot(), "/target", "card")._tag).toBe("Failed")
        expect(host.querySelector(".status")?.textContent).toBe("error: This page could not be prepared.")
        expect(host.querySelector<HTMLButtonElement>(".retry")?.hidden).toBe(false)

        // 2. The module loads on the retry: the data is reused, one entry, the page drawn.
        lazy.module.works = true
        host.querySelector<HTMLButtonElement>(".retry")!.click()
        yield* Effect.promise(() => expect.poll(() => router.snapshot().screen.routeId).toBe("target"))
        expect(targetLoads).toBe(1)
        expect(lazy.module.loads).toBe(2)
        expect(memory.entries()).toEqual(["/", "/target"])
        expect(host.textContent).toBe("ready target")

        // 3. Loaded once, kept: going back and forth asks nothing again.
        yield* router.back
        yield* Effect.promise(() => expect.poll(() => router.snapshot().screen.routeId).toBe("home"))
        yield* router.navigate("/target")
        expect(lazy.module.loads).toBe(2)
        expect(host.textContent).toBe("ready target")
        yield* close
      }),
      headless,
    ),
  ))

it("fails an immediate commit whose module cannot be had, drawn by the app's views, and draws the page on a retry", () =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const home = Route.define({ id: "home", load: () => Effect.succeed("home") })
        const feed = Route.define({ id: "feed", load: () => Effect.succeed("feed"), commit: "immediate" })
        const ready = flakyModule<Draw<Page.Props<typeof feed, "ready">>>((props) => text(`ready ${props.data}`))
        const loading = flakyModule<Draw<Page.Props<typeof feed, "loading">>>(() => text("feed skeleton"))
        const app = WebRouter.define({
          router: routerOf([
            { path: "/", route: home },
            { path: "/feed", route: feed },
          ]),
          pages: {
            home: { views: { ready: (props) => text(`ready ${props.data}`) } },
            feed: { views: { ready: Page.lazy(ready.load), loading: Page.lazy(loading.load) } },
          },
        })
        const { close, host, memory, router } = yield* mount(app, "/")

        // The URL moves at once; with no module, the app's loading view, then its error
        // view. A Ready screen has its views: this one is a failure, with the import's own.
        yield* router.navigate("/feed")
        expect(memory.entries()).toEqual(["/", "/feed"])
        yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Failed"))
        const screen = router.snapshot().screen
        expect(screen._tag === "Failed" && screen.error).toMatchObject({ _tag: "ViewUnavailable", routeId: "feed" })
        expect(
          screen._tag === "Failed" && screen.error._tag === "ViewUnavailable" && screen.error.cause,
        ).toBeInstanceOf(Error)
        expect(host.textContent).toContain("This page could not be prepared.")
        const retry = [...host.querySelectorAll("button")].find((button) => button.textContent === "Try again")
        expect(retry).toBeDefined()

        // A retry loads the page again, and its module with it.
        ready.module.works = true
        retry!.click()
        yield* Effect.promise(() => expect.poll(() => host.textContent).toBe("ready feed"))
        expect(memory.entries()).toEqual(["/", "/feed"])
        yield* close
      }),
      headless,
    ),
  ))
