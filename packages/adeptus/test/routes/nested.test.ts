import { Data, Deferred, Effect, Fiber, Layer, Queue, Schema, Stream } from "effect"
import { KeyValueStore } from "effect/persistence"
import { describe, expect, it } from "@effect/vitest"
import { Route, Router } from "../../src"
import { Store } from "../../src/advanced"
import * as Navigation from "../../src/navigation"
import type { AnyRoute, RouterService } from "../../src"
import { storeLayer } from "../support/defaults"
import { headless } from "../support/headless"

class Broken extends Data.TaggedError("Broken")<{}> {}

function teams() {
  const loads: Array<string> = []
  const failing = new Set<string>()
  let beforeLoad: (label: string) => Effect.Effect<void> = () => Effect.void
  const onLoad = (f: typeof beforeLoad) => {
    beforeLoad = f
  }
  const slow = (label: string) =>
    Effect.gen(function* () {
      loads.push(label)
      yield* beforeLoad(label)
      if (failing.has(label)) return yield* new Broken()
      return label
    })
  const params = Schema.Struct({ t: Schema.FiniteFromString })
  const members = Route.define({
    id: "members",
    params,
    load: ({ params }) => slow(`members ${params.t}`),
    onLoadError: () => "destination",
  })
  const settings = Route.define({
    id: "settings",
    params,
    load: ({ params }) => slow(`settings ${params.t}`),
    onLoadError: () => "destination",
  })
  const team = Route.define({
    id: "team",
    params,
    load: {
      success: Schema.String,
      key: ({ params }) => `team:${params.t}`,
      run: ({ params }) => slow(`team ${params.t}`),
    },
    onLoadError: () => "destination",
  })
  const home = Route.define({ id: "home", load: () => Effect.succeed("home") })
  return {
    loads,
    failing,
    onLoad,
    routes: Route.tree([
      { path: "/", route: home },
      { path: "/teams/:t", layout: team, index: members, children: [{ path: "settings", route: settings }] },
    ]),
    all: [home, team, members, settings] as const,
  }
}

type T = ReturnType<typeof teams>
type R = T["all"][number]

const run = <A>(body: (router: RouterService<R>, t: T) => Effect.Effect<A, unknown>) => {
  const t = teams()
  const program = Effect.gen(function* () {
    const memory = yield* Navigation.makeMemory("https://app.test/")
    const router = yield* Router.make({ routes: t.routes }).pipe(
      Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)),
    )
    yield* router.firstScreen
    return yield* body(router, t)
  })
  const services = storeLayer.pipe(Layer.provideMerge(KeyValueStore.layerMemory), Layer.merge(headless))
  return Effect.scoped(Effect.provide(program, services))
}

const layoutsOf = (router: RouterService<AnyRoute>) => {
  const screen = router.snapshot().screen
  return screen._tag === "Ready" || screen._tag === "Failed" ? screen.layouts : []
}

describe("nested routes", () => {
  it.effect("draws the page inside its layout, loading both at once", () =>
    run((router, t) =>
      Effect.gen(function* () {
        const entered = yield* Queue.unbounded<string>()
        const release = yield* Deferred.make<void>()
        t.onLoad((label) => Effect.andThen(Queue.offer(entered, label), Deferred.await(release)))
        const navigation = yield* Effect.forkChild(router.navigate("/teams/1"))
        // Neither load may finish before both have started.
        expect(new Set(yield* Queue.takeN(entered, 2))).toEqual(new Set(["team 1", "members 1"]))
        yield* Deferred.succeed(release, undefined)
        yield* Fiber.join(navigation)
        const screen = router.snapshot().screen
        expect(screen.routeId).toBe("members")
        expect(screen._tag === "Ready" && screen.data).toBe("members 1")
        expect(layoutsOf(router).map((layout) => [layout.routeId, layout.data])).toEqual([["team", "team 1"]])
      }),
    ),
  )

  it.effect("moving between the layout's children keeps the layout and its data, without loading it again", () =>
    run((router, t) =>
      Effect.gen(function* () {
        yield* router.navigate("/teams/1")
        const before = layoutsOf(router)[0]
        yield* router.navigate("/teams/1/settings")
        expect(router.snapshot().screen.routeId).toBe("settings")
        // The same layout, its data kept: matched anew by this navigation, a match of its own.
        const after = layoutsOf(router)[0]
        expect({ ...after, matchId: 0 }).toEqual({ ...before, matchId: 0 })
        expect(after?.matchId).not.toBe(before?.matchId)
        expect(t.loads.filter((label) => label === "team 1")).toHaveLength(1)
      }),
    ),
  )

  it.effect("a change to the layout's key reaches the layout in place, and the page is not drawn again", () =>
    run((router) =>
      Effect.gen(function* () {
        yield* router.navigate("/teams/1/settings")
        const page = router.snapshot().screen.screenId
        yield* router.store.set(Store.key("team:1", Schema.String), "renamed")
        yield* router.changes.pipe(
          Stream.filter(({ screen }) => screen._tag === "Ready" && screen.layouts[0]?.data === "renamed"),
          Stream.runHead,
        )
        expect(layoutsOf(router)[0]?.data).toBe("renamed")
        expect(router.snapshot().screen.screenId).toBe(page)
      }),
    ),
  )

  it.effect("a page that fails is drawn inside the layouts that loaded", () =>
    run((router, t) =>
      Effect.gen(function* () {
        t.failing.add("settings 2")
        yield* Effect.ignore(router.navigate("/teams/2/settings"))
        const screen = router.snapshot().screen
        expect(screen._tag).toBe("Failed")
        expect(screen.routeId).toBe("settings")
        expect(layoutsOf(router).map((layout) => layout.data)).toEqual(["team 2"])
      }),
    ),
  )

  it.effect("a layout that fails takes the screen at its own level", () =>
    run((router, t) =>
      Effect.gen(function* () {
        t.failing.add("team 3")
        yield* Effect.ignore(router.navigate("/teams/3"))
        const screen = router.snapshot().screen
        expect(screen._tag).toBe("Failed")
        expect(screen.routeId).toBe("team")
        expect(layoutsOf(router)).toEqual([])
      }),
    ),
  )

  it.effect("a layout is not a page by itself: an address under it that no child has is no route", () =>
    run((router) =>
      Effect.gen(function* () {
        const result = yield* router.navigate("/teams/4/nothing")
        expect(result._tag).toBe("DocumentLoad")
      }),
    ),
  )
})
