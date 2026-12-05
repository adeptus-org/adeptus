import { Data, Effect, Layer, Schema } from "effect"
import { KeyValueStore } from "effect/persistence"
import { describe, expect, it } from "vitest"
import { Route, Router } from "../src/router"
import { Store, Navigation } from "../src/router/advanced"
import type { AnyRoute, RouterService } from "../src/router"

class Broken extends Data.TaggedError("Broken")<{}> {}

function teams() {
  const loads: Array<string> = []
  const failing = new Set<string>()
  const slow = (label: string) =>
    Effect.gen(function*() {
      loads.push(label)
      yield* Effect.sleep("20 millis")
      if (failing.has(label)) return yield* new Broken()
      return label
    })
  const params = Schema.Struct({ t: Schema.FiniteFromString })
  const members = Route.define("/teams/:t", {
    id: "members",
    params,
    load: ({ params }) => slow(`members ${params.t}`),
    onLoadError: () => "destination",
  })
  const settings = Route.define("/teams/:t/settings", {
    id: "settings",
    params,
    load: ({ params }) => slow(`settings ${params.t}`),
    onLoadError: () => "destination",
  })
  const team = Route.define("/teams/:t", {
    id: "team",
    params,
    key: ({ params }) => `team:${params.t}`,
    load: ({ params }) => slow(`team ${params.t}`),
    onLoadError: () => "destination",
    children: [members, settings],
  })
  const home = Route.define("/", { id: "home", load: () => Effect.succeed("home") })
  return { loads, failing, routes: [home, team] as const, all: [home, team, members, settings] as const }
}

type T = ReturnType<typeof teams>
type R = T["all"][number]

const run = <A>(body: (router: RouterService<R>, t: T) => Effect.Effect<A, unknown>) => {
  const t = teams()
  const program = Effect.gen(function*() {
    const memory = yield* Navigation.makeMemory("https://app.test/")
    const router = yield* Router.make<R>({ routes: t.routes }).pipe(
      Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)),
    )
    yield* Effect.sleep("10 millis")
    return yield* body(router, t)
  })
  const services = Store.layer.pipe(Layer.provideMerge(KeyValueStore.layerMemory))
  return Effect.runPromise(Effect.scoped(Effect.provide(program, services)) as Effect.Effect<A, unknown, never>)
}

const layoutsOf = (router: RouterService<AnyRoute>) => {
  const screen = router.snapshot().screen
  return screen._tag === "Ready" || screen._tag === "Failed" ? screen.layouts : []
}

describe("nested routes", () => {
  it("draws the page inside its layout, loading both at once", () =>
    run((router, t) =>
      Effect.gen(function*() {
        const started = Date.now()
        yield* router.navigate("/teams/1")
        // Two loads of 20 ms each, side by side, not one after the other.
        expect(Date.now() - started).toBeLessThan(38)
        const screen = router.snapshot().screen
        expect(screen.routeId).toBe("members")
        expect(screen._tag === "Ready" && screen.data).toBe("members 1")
        expect(layoutsOf(router).map((layout) => [layout.routeId, layout.data])).toEqual([["team", "team 1"]])
        expect(t.loads).toEqual(["team 1", "members 1"])
      })))

  it("moving between the layout's children keeps the layout and its data, without loading it again", () =>
    run((router, t) =>
      Effect.gen(function*() {
        yield* router.navigate("/teams/1")
        const before = layoutsOf(router)[0]
        yield* router.navigate("/teams/1/settings")
        expect(router.snapshot().screen.routeId).toBe("settings")
        expect(layoutsOf(router)[0]).toEqual(before)
        expect(t.loads.filter((label) => label === "team 1")).toHaveLength(1)
      })))

  it("a change to the layout's key reaches the layout in place, and the page is not drawn again", () =>
    run((router) =>
      Effect.gen(function*() {
        yield* router.navigate("/teams/1/settings")
        const page = router.snapshot().screen.screenId
        yield* router.store.set(Store.key<string>("team:1"), "renamed")
        yield* Effect.sleep("10 millis")
        expect(layoutsOf(router)[0]?.data).toBe("renamed")
        expect(router.snapshot().screen.screenId).toBe(page)
      })))

  it("a page that fails is drawn inside the layouts that loaded", () =>
    run((router, t) =>
      Effect.gen(function*() {
        t.failing.add("settings 2")
        yield* Effect.ignore(router.navigate("/teams/2/settings"))
        const screen = router.snapshot().screen
        expect(screen._tag).toBe("Failed")
        expect(screen.routeId).toBe("settings")
        expect(layoutsOf(router).map((layout) => layout.data)).toEqual(["team 2"])
      })))

  it("a layout that fails takes the screen at its own level", () =>
    run((router, t) =>
      Effect.gen(function*() {
        t.failing.add("team 3")
        yield* Effect.ignore(router.navigate("/teams/3"))
        const screen = router.snapshot().screen
        expect(screen._tag).toBe("Failed")
        expect(screen.routeId).toBe("team")
        expect(layoutsOf(router)).toEqual([])
      })))

  it("a layout is not a page by itself: an address under it that no child has is no route", () =>
    run((router) =>
      Effect.gen(function*() {
        const result = yield* router.navigate("/teams/4/nothing")
        expect(result._tag).toBe("DocumentLoad")
      })))
})
