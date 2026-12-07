// @vitest-environment happy-dom
import { Effect, Exit, Layer, Scope } from "effect"
import { expect, it } from "vitest"
import { LinkStatus, Route } from "../src/router"
import type { AnyRoute, RouterService } from "../src/router"
import { Navigation } from "../src/router/advanced"
import { Page, WebRouter } from "../src/router/web"
import type { View } from "../src/router/web"

const text = (value: string) => document.createTextNode(value)

/** A module that fails to load until it is told to work, counting its loads. */
const flakyModule = <V>(view: V) => {
  const module = { works: false, loads: 0 }
  const load = () => {
    module.loads++
    return module.works ? Promise.resolve(view) : Promise.reject(new Error("Failed to fetch dynamically imported module"))
  }
  return { module, load }
}

/** Builds the router over a history in memory, drawn into `host`. */
const mount = <const Routes extends ReadonlyArray<AnyRoute>>(
  routes: Routes,
  pages: ReadonlyArray<Page.Any>,
  start: string,
) =>
  Effect.gen(function*() {
    const host = document.createElement("main")
    const memory = yield* Navigation.makeMemory(`https://app.test${start}`)
    const scope = yield* Scope.make()
    const context = yield* Layer.buildWithScope(
      WebRouter.layer({
        routes,
        pages: pages as never,
        root: host,
      }).pipe(Layer.provide(WebRouter.platform({ storage: "memory", navigation: Layer.succeed(Navigation.Navigation, memory.backend) }))),
      scope,
    )
    const router = (yield* Effect.provide(WebRouter.typed(routes), context)) as RouterService<AnyRoute>
    yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Ready"))
    return { host, memory, router, close: Scope.close(scope, Exit.void) }
  })

it("keeps a when-ready navigation at its origin when its view's module fails, and retries with the data still fresh", () =>
  Effect.runPromise(Effect.gen(function*() {
    let targetLoads = 0
    const home = Route.define("/", { id: "home", load: () => Effect.succeed("home") })
    const target = Route.define("/target", {
      id: "target",
      load: () => Effect.sync(() => ++targetLoads).pipe(Effect.as("target")),
      staleTime: "1 minute",
    })
    const lazy = flakyModule<View<Page.Props<typeof target, "ready">>>((props) => text(`ready ${props.data}`))

    // The origin draws a link and what its navigation says, with a retry.
    const homeView: Page.View<typeof home> = (props) => {
      const box = document.createElement("div")
      const status = document.createElement("p")
      status.className = "status"
      const retry = document.createElement("button")
      retry.className = "retry"
      retry.addEventListener("click", () => props.navigate("/target", { key: "card" }))
      box.append(text(`ready ${props.data}`), status, retry)
      props.linkState("/target", (state) => {
        status.textContent = LinkStatus.match(state, {
          Idle: () => "idle",
          Loading: () => "loading",
          Failed: ({ message }) => `error: ${message}`,
        })
        retry.hidden = !LinkStatus.guards.Failed(state)
      }, { key: "card" })
      return box
    }
    const pages = [
      Page.of(home, { views: { ready: homeView } }),
      Page.of(target, { views: { ready: Page.lazy(lazy.load) } }),
    ]
    const { close, host, memory, router } = yield* mount([home, target], pages, "/")

    // 1. From the origin, a when-ready route: its loader succeeds, its module fails.
    const first = yield* Effect.exit(router.navigate("/target", { key: "card" }))
    expect(Exit.isFailure(first) && first.cause.reasons[0]?._tag === "Fail" && first.cause.reasons[0].error._tag)
      .toBe("ViewUnavailable")
    expect(targetLoads).toBe(1)
    expect(lazy.module.loads).toBe(1)
    // The URL and the screen are the origin's, and the history did not grow.
    expect(memory.entries()).toEqual(["/"])
    expect(router.snapshot().screen.routeId).toBe("home")
    expect(host.textContent).toContain("ready home")
    // The link says why, and offers to try again.
    expect(router.link(router.snapshot(), "/target", "card")._tag).toBe("Failed")
    expect(host.querySelector(".status")?.textContent).toBe("error: No se pudo preparar esta página.")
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
  })))

it("fails an immediate commit whose module cannot be had, drawn by the app's views, and draws the page on a retry", () =>
  Effect.runPromise(Effect.gen(function*() {
    const home = Route.define("/", { id: "home", load: () => Effect.succeed("home") })
    const feed = Route.define("/feed", { id: "feed", load: () => Effect.succeed("feed"), commit: "immediate" })
    const ready = flakyModule<View<Page.Props<typeof feed, "ready">>>((props) => text(`ready ${props.data}`))
    const loading = flakyModule<View<Page.Props<typeof feed, "loading">>>(() => text("feed skeleton"))
    const pages = [
      Page.of(home, { views: { ready: (props) => text(`ready ${props.data}`) } }),
      Page.of(feed, { views: { ready: Page.lazy(ready.load), loading: Page.lazy(loading.load) } }),
    ]
    const { close, host, memory, router } = yield* mount([home, feed], pages, "/")

    // The URL moves at once; with no module, the app's loading view, then its error
    // view. A Ready screen has its views: this one is a failure, with the import's own.
    yield* router.navigate("/feed")
    expect(memory.entries()).toEqual(["/", "/feed"])
    yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Failed"))
    const screen = router.snapshot().screen
    expect(screen._tag === "Failed" && screen.error).toMatchObject({ _tag: "ViewUnavailable", routeId: "feed" })
    expect(screen._tag === "Failed" && screen.error._tag === "ViewUnavailable" && screen.error.cause).toBeInstanceOf(Error)
    expect(host.textContent).toContain("No se pudo preparar esta página.")
    const retry = [...host.querySelectorAll("button")].find((button) => button.textContent === "Reintentar")
    expect(retry).toBeDefined()

    // A retry loads the page again, and its module with it.
    ready.module.works = true
    retry!.click()
    yield* Effect.promise(() => expect.poll(() => host.textContent).toBe("ready feed"))
    expect(memory.entries()).toEqual(["/", "/feed"])
    yield* close
  })))
