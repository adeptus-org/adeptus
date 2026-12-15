// @vitest-environment happy-dom
import { Effect, Layer } from "effect"
import { expect, it } from "vitest"
import { Route, Router } from "../../src"
import * as Navigation from "../../src/navigation"
import { dom, type ViewProps } from "../../src/web"
import { Dom, Outlet, Views } from "../../src/web/advanced"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

// The view was a method, whose parameter is compared
// both ways, so a view asking for a field the loader does not return compiled and
// died on screen. It is now a type error, kept here as one; the runtime half of the
// original test checks a view that does fit. Views live in the web's table since
// the routes stopped drawing, and the table keeps the same guarantee.

const page = Route.define({
  id: "p",
  load: () => Effect.succeed({ id: "p" }),
})

export function viewAsksForMore() {
  return Views.make(Route.tree([{ path: "/", route: page }]), {
    p: {
      view: {
        // @ts-expect-error The view asks for `name`, which the loader does not return.
        ready: (props: ViewProps<{}, { id: string; name: string }, {}>) =>
          document.createTextNode(props.data.name.toUpperCase()),
      },
    },
  })
}

const named = (props: ViewProps<{}, { id: string; name: string }, {}>) =>
  document.createTextNode(props.data.name.toUpperCase())

export function namedViewAsksForMore() {
  const inferred = Route.define({
    id: "p",
    load: ({ url }) => Effect.succeed({ id: url.pathname }),
  })
  return Views.make(Route.tree([{ path: "/", route: inferred }]), {
    // @ts-expect-error Passed by name, for a loader that returns less.
    p: { view: { ready: named } },
  })
}

it("a route view is drawn with what its loader returns", async () => {
  const fits = Route.define({
    id: "p",
    load: () => Effect.succeed({ id: "p", name: "atlas" }),
  })
  const tree = Route.tree([{ path: "/", route: fits }])
  const views = Views.make(tree, { p: { view: { ready: named } } })
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const backend = yield* Navigation.makeMemory("https://app.test/")
        const router = yield* Router.make({ routes: tree }).pipe(
          Effect.provide(Layer.succeed(Navigation.Navigation, backend.backend)),
        )
        yield* router.firstScreen
        const host = document.createElement("div")
        yield* Outlet.mount(router, host, views, {
          notFound: dom(() => document.createTextNode("not found")),
          errorView: dom(() => document.createTextNode("error")),
          loadingView: dom(() => document.createTextNode("loading")),
        }).pipe(Effect.provide(Dom.layer({ document, base: () => new URL("https://app.test/") })))
        expect(host.textContent).toBe("ATLAS")
      }),
    ).pipe(Effect.provide(Layer.merge(layerMemory, headless))),
  )
})
