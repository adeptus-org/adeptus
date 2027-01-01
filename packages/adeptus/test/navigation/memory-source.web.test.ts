// @vitest-environment happy-dom
// A history in memory hears no link: code that does tells it which one was pressed
// (`source`), and the router marks that link as it marks one the browser tells it of.
import { Deferred, Effect, Exit, Layer, Scope } from "effect"
import { expect, it } from "@effect/vitest"
import { Route } from "../../src"
import * as Caches from "../../src/cache"
import * as Navigation from "../../src/navigation"
import { Page, WebRouter } from "../../src/web"
import { eventually } from "../support/eventually"
import { headless } from "../support/headless"
import { routerIn, routerOf } from "../support/router"

it.live("a link given as the source of a navigation in memory says how it goes, through redirects", () =>
  Effect.gen(function* () {
    const root = document.createElement("div")
    document.body.replaceChildren(root)
    const gate = yield* Deferred.make<string>()

    const home = Route.define({ id: "home", load: () => Effect.succeed("Home") })
    const slow = Route.define({ id: "slow", load: () => Effect.never })
    const down = Route.define({
      id: "down",
      load: () => Effect.andThen(Deferred.await(gate), Effect.fail("offline")),
    })
    const old = Route.define({ id: "old", guard: () => Route.redirect("/down"), load: () => Effect.succeed("Old") })
    const app = WebRouter.define({
      router: routerOf([
        { path: "/", route: home },
        { path: "/slow", route: slow },
        { path: "/down", route: down },
        { path: "/old", route: old },
      ]),
      pages: {
        home: {
          views: {
            ready: Page.template(home, (_p, { el }) =>
              el("nav", {}, el("a", { href: "/slow" }, "Slow"), el("a", { href: "/old" }, "Old")),
            ),
          },
        },
        slow: { views: { ready: Page.template(slow, (_p, { el }) => el("p", {}, "Slow")) } },
        down: { views: { ready: Page.template(down, (_p, { el }) => el("p", {}, "Down")) } },
        old: { views: { ready: Page.template(old, (_p, { el }) => el("p", {}, "Old")) } },
      },
    })
    const { backend } = yield* Navigation.makeMemory("https://app.test/")
    const platform = Layer.mergeAll(
      WebRouter.platform({ cache: Caches.memory, navigation: Layer.succeed(Navigation.Navigation, backend) }),
      headless,
    )
    const scope = yield* Effect.acquireRelease(Scope.make(), (scope) => Scope.close(scope, Exit.void))
    const context = yield* Layer.buildWithScope(
      WebRouter.layer(app, { root, pendingAfter: 1 }).pipe(Layer.provide(platform)),
      scope,
    )
    const router = routerIn(context, app.router)
    yield* router.firstScreen

    const link = (href: string) => root.querySelector<HTMLElement>(`a[href="${href}"]`)
    const marks = () => ["/slow", "/old"].map((href) => link(href)?.dataset.navigation)
    const press = (href: string) =>
      backend.navigate(href, Navigation.navigateOptions("auto", Navigation.RouterInfo.make({}), { source: link(href) }))

    yield* press("/slow")
    yield* eventually(() => marks()[0] === "pending")
    expect(marks()).toEqual(["pending", undefined])

    // Another link takes the mark, and keeps it where its guard leads.
    yield* press("/old")
    yield* eventually(() => router.snapshot().origin?.href === "/down" && marks()[1] === "pending")
    expect(marks()).toEqual([undefined, "pending"])

    yield* Deferred.succeed(gate, "answered")
    yield* eventually(() => marks()[1] === "failed")
    expect(marks()).toEqual([undefined, "failed"])

    // Reloaded, no link started it.
    yield* backend.reload(Navigation.RouterInfo.make({}))
    yield* eventually(() => marks()[1] === undefined)
    expect(marks()).toEqual([undefined, undefined])
  }),
)
