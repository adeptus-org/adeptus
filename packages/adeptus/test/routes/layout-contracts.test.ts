import { Context, Deferred, Effect, Layer, Option, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { Route, Router, Session } from "../../src"
import { Store } from "../../src/advanced"
import * as Navigation from "../../src/navigation"
import { matchChain, rootsOf, selectRoute } from "../../src/core/route/Route"
import { layerMemory } from "../support/defaults"
import { headless, type Drawing } from "../support/headless"

const scope = <A, E>(
  program: Effect.Effect<
    A,
    E,
    Store.Store | Store.Ports | Session.SessionIdentity | Drawing | Navigation.Navigation | import("effect/Scope").Scope
  >,
) =>
  Effect.runPromise(
    program.pipe(
      Effect.scoped,
      Effect.provide(Layer.merge(layerMemory, headless)),
      Effect.provide(Navigation.layerMemory("https://app.test/")),
    ),
  )

const home = Route.define({ id: "home", load: () => Effect.succeed("home") })
const layoutKeys = (screen: { _tag: string; layouts?: ReadonlyArray<{ key: string }> }) =>
  screen.layouts?.map((l) => l.key) ?? []
describe("the navigation contract of layouts", () => {
  it("the initial load cannot draw after a committed push", () =>
    scope(
      Effect.gen(function* () {
        const started = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()
        const first = Route.define({
          id: "first",
          load: () => Effect.andThen(Deferred.succeed(started, undefined), Deferred.await(release)),
        })
        const next = Route.define({ id: "next", load: () => Effect.succeed("siguiente") })
        const router = yield* Router.make({
          routes: Route.tree([
            { path: "/", route: first },
            { path: "/next", route: next },
          ]),
        })
        yield* Deferred.await(started)
        yield* router.navigate("/next")
        expect(router.snapshot().screen.href).toBe("/next")
        yield* Deferred.succeed(release, undefined)
        yield* Effect.sleep("25 millis")
        return router.snapshot().screen.href
      }),
    ).then((href) => expect(href).toBe("/next")))

  it("an immediate layout is loaded and kept on the first visit to its child", () =>
    scope(
      Effect.gen(function* () {
        let parentLoads = 0
        const child = Route.define({ id: "child", commit: "immediate", load: () => Effect.succeed("child") })
        const layout = Route.define({ id: "layout", load: () => Effect.sync(() => ++parentLoads) })
        const router = yield* Router.make({
          routes: Route.tree([
            { path: "/", route: home },
            { path: "/p", layout: layout, children: [{ path: "c", route: child }] },
          ]),
        })
        yield* router.navigate("/p/c")
        yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Ready"))
        return { parentLoads, layoutCount: layoutKeys(router.snapshot().screen).length }
      }),
    ).then((value) => expect(value).toEqual({ parentLoads: 1, layoutCount: 1 })))

  it("a layout without a key keeps its identity between siblings", () =>
    scope(
      Effect.gen(function* () {
        let loads = 0
        const a = Route.define({ id: "a", load: () => Effect.succeed("a") })
        const b = Route.define({ id: "b", load: () => Effect.succeed("b") })
        const layout = Route.define({ id: "layout", load: () => Effect.sync(() => ++loads) })
        const router = yield* Router.make({
          routes: Route.tree([
            { path: "/", route: home },
            {
              path: "/p",
              layout: layout,
              children: [
                { path: "a", route: a },
                { path: "b", route: b },
              ],
            },
          ]),
        })
        yield* router.navigate("/p/a")
        const first = layoutKeys(router.snapshot().screen)
        yield* router.navigate("/p/b")
        return { loads, first, second: layoutKeys(router.snapshot().screen) }
      }),
    ).then(({ loads, first, second }) => expect({ loads, second }).toEqual({ loads: 1, second: first })))

  it("a failure to decode the parent's params keeps the child from loading", () =>
    scope(
      Effect.gen(function* () {
        let childLoads = 0
        const child = Route.define({
          id: "child",
          params: Schema.Struct({ id: Schema.String }),
          load: () => Effect.sync(() => ++childLoads),
        })
        const layout = Route.define({
          id: "layout",
          params: Schema.Struct({ id: Schema.FiniteFromString }),
          load: () => Effect.succeed("parent"),
        })
        const router = yield* Router.make({
          routes: Route.tree([
            { path: "/", route: home },
            { path: "/p/:id", layout: layout, children: [{ path: "c", route: child }] },
          ]),
        })
        yield* router.navigate("/p/abc/c")
        const { routeId, _tag } = router.snapshot().screen
        return { routeId, _tag, childLoads }
      }),
    ).then((value) => expect(value).toEqual({ routeId: "layout", _tag: "Invalid", childLoads: 0 })))

  it("a root layout can hold a route with an absolute URL", () => {
    const child = Route.define({ id: "child", load: () => Effect.succeed("child") })
    const layout = Route.define({ id: "root", load: () => Effect.succeed("root") })
    expect(
      Option.getOrNull(
        selectRoute(rootsOf(Route.tree([{ path: "/", layout, children: [{ path: "c", route: child }] }])), "/c"),
      )?.page.route.id,
    ).toBe("child")
  })

  it("the services of descendants are part of the static contract of Router.make", async () => {
    class ChildStore extends Context.Service<ChildStore, { read: () => string }>()("review/ChildStore") {}
    const child = Route.define({ id: "child", load: () => Effect.map(ChildStore, (store) => store.read()) })
    const layout = Route.define({ id: "layout", load: () => Effect.succeed("layout") })
    const program = Effect.gen(function* () {
      const router = yield* Router.make({
        routes: Route.tree([{ path: "/p", layout: layout, children: [{ path: "c", route: child }] }]),
      })
      yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).not.toBe("Loading"))
      return router.snapshot().screen._tag
    }).pipe(
      Effect.scoped,
      Effect.provide(Navigation.layerMemory("https://app.test/p/c")),
      Effect.provide(Layer.merge(layerMemory, headless)),
    )
    // Adapted to the fix: the type now requires ChildStore, so leaving it out does not compile.
    // @ts-expect-error The child's ChildStore is part of what Router.make needs.
    const unchecked: Effect.Effect<string, never, never> = program
    void unchecked
    expect(await Effect.runPromise(program.pipe(Effect.provideService(ChildStore, { read: () => "stored" })))).toBe(
      "Ready",
    )
  })

  it("a malformed percent escape in a leaf parameter is refused", () => {
    const r = Route.define({ id: "p", params: Schema.Struct({ id: Schema.String }), load: () => Effect.void })
    // Adapted: matching is an Effect, since a params schema may be asynchronous.
    expect(
      Option.getOrNull(
        Effect.runSync(
          matchChain(rootsOf(Route.tree([{ path: "/p/:id", route: r }])), new URL("https://app.test/p/%zz")),
        ),
      )?.page,
    ).toMatchObject({ _tag: "Invalid", error: { _tag: "InvalidRouteParams" } })
  })
})
