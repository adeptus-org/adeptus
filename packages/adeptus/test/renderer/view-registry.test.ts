// @vitest-environment happy-dom
import { Effect, Layer, Option } from "effect"
import { expect, expectTypeOf, it } from "@effect/vitest"
import { LoadFailed, Route, Router } from "../../src"
import type { TreeEntry } from "../../src"
import * as Navigation from "../../src/navigation"
import { Dom, Outlet, Views, defaults } from "../../src/web/advanced"
import type { ReadyProps, ViewTools } from "../../src/dom/DomView"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

const title = Route.define({ id: "title", load: () => Effect.fail("unavailable") })
const price = Route.define({ id: "price", load: () => Effect.succeed(42) })
const tree = Route.tree([
  { path: "/title", route: title },
  { path: "/price", route: price },
])
const views = Views.make(tree, {
  title: {
    view: {
      ready: () => document.createTextNode("title"),
      error: ({ error }) =>
        document.createTextNode(error._tag === "LoadFailed" ? error.error.toUpperCase() : error.message),
    },
  },
  price: { view: { ready: ({ data }) => document.createTextNode(data.toFixed(2)) } },
})

export function typeChecks(tools: ViewTools, id: "title" | "price", readyPrice: ReadyProps<typeof price>) {
  const text = Option.getOrThrow(Option.getOrThrow(Option.getOrThrow(views.of("title")).error).now())
  const invalid = new LoadFailed({ routeId: "title", error: 42 })
  if (text._tag === "DomView") {
    text.draw({ ...tools, error: new LoadFailed({ routeId: "title", error: "unavailable" }), retry: Option.none() })
    // @ts-expect-error The title route's loader cannot produce a numeric failure.
    text.draw({ ...tools, error: invalid, retry: Option.none() })
  }
  const available = Option.getOrThrow(views.of(id)).ready.now()
  if (available._tag === "Some" && available.value._tag === "DomView") {
    // @ts-expect-error Looking up two possible ids must not let either one's data reach the other.
    available.value.draw(readyPrice)
  }
  const fallback = defaults.fallbacksOf<typeof title | typeof price>({
    error: ({ error }) =>
      document.createTextNode(error._tag === "LoadFailed" ? error.error.toUpperCase() : error.message),
  }).errorView
  if (fallback._tag === "DomView") {
    // @ts-expect-error Fallbacks for this tree accept only its declared loader failures.
    fallback.draw({ ...tools, error: invalid, retry: Option.none() })
  }
  // @ts-expect-error The public registry does not accept an independently selected result type.
  Views.fromEntries<typeof title>([])
}

export function erasedLookup(entries: ReadonlyArray<TreeEntry>) {
  const registry = Views.make(Route.tree(entries), {
    title: {
      view: {
        ready: ({ data }) => {
          expectTypeOf(data).toBeUnknown()
          return document.createTextNode(String(data))
        },
      },
    },
  })
  const drawn = Option.getOrThrow(registry.of("title"))
  expectTypeOf(drawn.ready.load).not.toBeNever()
  const view = Option.getOrThrow(drawn.ready.now())
  if (view._tag === "DomView") {
    expectTypeOf<Parameters<typeof view.draw>[0]["data"]>().toBeUnknown()
  }
}

const env = Layer.mergeAll(
  layerMemory,
  headless,
  Navigation.layerMemory("https://views.test/price"),
  Dom.layer({ document, base: () => new URL("https://views.test/") }),
)

it.effect("renders data and errors through the slots of their mounted descriptors", () =>
  Effect.gen(function* () {
    const router = yield* Router.make({ routes: tree })
    yield* router.firstScreen
    const host = document.createElement("main")
    yield* Outlet.mount(router, host, views, defaults.fallbacksOf({}))
    expect(host.textContent).toBe("42.00")
    const initial = yield* Navigation.makeMemory("https://views.test/title")
    const failing = yield* Router.make({ routes: tree }).pipe(
      Effect.provideService(Navigation.Navigation, initial.backend),
    )
    yield* failing.firstScreen
    const other = document.createElement("main")
    yield* Outlet.mount(failing, other, views, defaults.fallbacksOf({}))
    expect(other.textContent).toBe("UNAVAILABLE")
  }).pipe(Effect.scoped, Effect.provide(env)),
)

it.effect("rejects a registry from another tree with the same route ids before drawing", () =>
  Effect.gen(function* () {
    const anotherPrice = Route.define({ id: "price", load: () => Effect.succeed(13) })
    const otherTree = Route.tree([
      { path: "/price", route: anotherPrice },
      { path: "/title", route: title },
    ])
    const error = yield* Effect.flip(
      Effect.gen(function* () {
        const router = yield* Router.make({ routes: otherTree })
        yield* router.firstScreen
        yield* Outlet.mount(router, document.createElement("main"), views, defaults.fallbacksOf({}))
      }).pipe(Effect.scoped, Effect.provide(env)),
    )
    expect(error.message).toMatch(/another route tree/)
  }),
)

export function conditionalDescriptor(numeric: boolean) {
  const text = Route.define({ id: "same", load: () => Effect.succeed("a") })
  const number = Route.define({ id: "same", load: () => Effect.succeed(1) })
  const maybe = Route.tree([{ path: "/", route: numeric ? number : text }])
  Views.make(maybe, {
    // @ts-expect-error The mounted alternative can return a string.
    same: { view: { ready: (props: ReadyProps<typeof number>) => document.createTextNode(props.data.toFixed()) } },
  })
}

const otherPrice = Route.define({ id: "price", load: () => Effect.succeed("text") })

export function snapshotOfDifferentRoute(router: Router<typeof otherPrice | typeof title>, host: HTMLElement) {
  // @ts-expect-error A valid tree alone cannot type somebody else's snapshot and subscription.
  return Outlet.mount({ ...router, tree }, host, views, defaults.fallbacksOf({}))
}
