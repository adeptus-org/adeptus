// @vitest-environment happy-dom
import { Effect, Layer } from "effect"
import { expect, it } from "vitest"
import { DataCache, NavigationBackend, Outlet, Route, Router, type ViewProps } from "../../src/router"

// From the review of a9f6224. The view was a method, whose parameter is compared
// both ways, so a view asking for a field the loader does not return compiled and
// died on screen. It is now a type error, kept here as one; the runtime half of the
// original test checks a view that does fit.

export function viewAsksForMore() {
  return Route.define("/", {
    id: "p",
    load: () => Effect.succeed({ id: "p" }),
    // @ts-expect-error The view asks for `name`, which the loader does not return.
    view: (props: ViewProps<{}, { id: string; name: string }, {}, never>) =>
      document.createTextNode(props.data.name.toUpperCase()),
  })
}

const named = (props: ViewProps<{}, { id: string; name: string }, {}, never>) =>
  document.createTextNode(props.data.name.toUpperCase())

export function namedViewAsksForMore() {
  return Route.define("/", {
    id: "p",
    load: ({ url }) => Effect.succeed({ id: url.pathname }),
    // @ts-expect-error Passed by name, with a loader that is inferred after it.
    view: named,
  })
}

it("a route view is drawn with what its loader returns", async () => {
  const page = Route.define("/", {
    id: "p",
    load: () => Effect.succeed({ id: "p", name: "atlas" }),
    view: named,
  })
  await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const backend = yield* NavigationBackend.makeMemory("https://app.test/")
    const router = yield* Router.make({ routes: [page] }).pipe(
      Effect.provide(Layer.succeed(NavigationBackend.NavigationBackend, backend.backend)),
    )
    yield* Effect.sleep("10 millis")
    const host = document.createElement("div")
    yield* Outlet.mount(router, host, {
      notFound: () => document.createTextNode("not found"),
      errorView: () => document.createTextNode("error"),
      loadingView: () => document.createTextNode("loading"),
    })
    expect(host.textContent).toBe("ATLAS")
  })).pipe(Effect.provide(DataCache.layerMemory)))
})
