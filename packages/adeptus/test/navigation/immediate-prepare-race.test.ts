// An `immediate` commit whose views are ready before its data, and whose data fails:
// which screens does the router publish, in order? Measured on the test's clock.
import { Clock, Effect, Layer, Schema } from "effect"
import { TestClock } from "effect/testing"
import { KeyValueStore } from "effect/persistence"
import { describe, expect, it } from "@effect/vitest"
import { Route, Router } from "../../src"
import type { AnyRoute, RouterService } from "../../src"
import { ViewUnavailable } from "../../src/core/errors"
import { RouteId } from "../../src/core/Ids"
import * as Navigation from "../../src/navigation"
import * as Renderer from "../../src/core/Renderer"
import { storeLayer } from "../support/defaults"
import { headless } from "../support/headless"

class Boom extends Schema.TaggedError<Boom>()("Boom", {}) {}

const run = (prepareMillis: number) =>
  Effect.gen(function* () {
    yield* Effect.forkScoped(Effect.forever(Effect.andThen(TestClock.adjust("1 millis"), Effect.yieldNow)))
    const home = Route.define({ id: "home", load: () => Effect.succeed("home") })
    const feed = Route.define({
      id: "feed",
      load: () => Effect.andThen(Effect.sleep("20 millis"), Effect.fail(new Boom())),
      commit: "immediate",
    })
    const prepared: Array<string> = []
    const renderer: Renderer.RendererShape = {
      show: (_, apply) => apply,
      prepare: (target) =>
        Effect.andThen(
          Effect.sleep(`${prepareMillis} millis`),
          Effect.flatMap(Clock.currentTimeMillis, (now) =>
            Effect.sync(() => prepared.push(`${target.state}:${target.routeIds.join("/")}@${now}`)),
          ),
        ),
    }
    const memory = yield* Navigation.makeMemory("https://app.test/")
    const router = yield* Router.make({
      routes: Route.tree([
        { path: "/", route: home },
        { path: "/feed", route: feed },
      ]),
    }).pipe(
      Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)),
      Effect.provide(Renderer.layer(renderer)),
    )
    yield* Effect.sleep("5 millis")
    const screens: Array<string> = []
    const t0 = yield* Clock.currentTimeMillis
    const clock = yield* Clock.Clock
    router.subscribe((state) => {
      const tag = `${state.screen._tag}:${state.screen.routeId}`
      if (!screens.some((s) => s.startsWith(tag))) screens.push(`${tag}@${clock.currentTimeMillisUnsafe() - t0}`)
    })
    yield* router.navigate("/feed")
    yield* Effect.sleep("200 millis")
    return { screens, prepared }
  }).pipe(
    Effect.scoped,
    Effect.provide(storeLayer.pipe(Layer.provideMerge(KeyValueStore.layerMemory), Layer.merge(headless))),
    Effect.provide(headless),
  )

describe("immediate commit: views ready before data that fails", () => {
  it.effect("prepare first (5ms), load fails at 20ms", () =>
    Effect.gen(function* () {
      const { screens, prepared } = yield* run(5)
      // Never Ready. The loading views are asked for first, then the ready ones beside
      // the data, then the error ones once the data failed.
      expect(screens).toEqual(["Loading:feed@0", "Failed:feed@25"])
      expect(prepared.map((p) => p.split("@")[0])).toEqual(["ready:home", "loading:feed", "ready:feed", "error:feed"])
    }),
  )
  it.effect("load fails first (20ms), each prepare takes 40ms", () =>
    Effect.gen(function* () {
      const { screens } = yield* run(40)
      // The data fails at 20ms: the failure waits for its error views (40ms), not for
      // the ready views it will not draw. Drawn at 60ms, not 80.
      expect(screens).toEqual(["Loading:feed@0", "Failed:feed@60"])
    }),
  )
})

/** A router whose renderer cannot have the ready view of `missing`, on the test's clock. */
const withMissingView = <A>(
  missing: string,
  start: string,
  body: (router: RouterService<AnyRoute>) => Effect.Effect<A, unknown>,
) =>
  Effect.gen(function* () {
    yield* Effect.forkScoped(Effect.forever(Effect.andThen(TestClock.adjust("1 millis"), Effect.yieldNow)))
    const home = Route.define({ id: "home", load: () => Effect.succeed("home") })
    const feed = Route.define({
      id: "feed",
      load: () => Effect.as(Effect.sleep("10 millis"), "feed"),
      commit: "immediate",
    })
    const member = Route.define({ id: "member", load: () => Effect.succeed("member") })
    const team = Route.define({ id: "team", load: () => Effect.succeed("team") })
    const renderer: Renderer.RendererShape = {
      show: (_, apply) => apply,
      prepare: (target) =>
        Effect.when(
          Effect.fail(
            new ViewUnavailable({ routeId: RouteId.make(missing), reason: "offline", cause: new Error("offline") }),
          ),
          Effect.sync(() => target.state === "ready" && target.routeIds.includes(RouteId.make(missing))),
        ).pipe(Effect.asVoid),
    }
    const memory = yield* Navigation.makeMemory(`https://app.test${start}`)
    const router = yield* Router.make({
      routes: Route.tree([
        { path: "/", route: home },
        { path: "/feed", route: feed },
        { path: "/team", layout: team, children: [{ path: "member", route: member }] },
      ]),
    }).pipe(
      Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)),
      Effect.provide(Renderer.layer(renderer)),
    )
    yield* Effect.sleep("5 millis")
    return yield* body(router as RouterService<AnyRoute>)
  }).pipe(
    Effect.scoped,
    Effect.provide(storeLayer.pipe(Layer.provideMerge(KeyValueStore.layerMemory), Layer.merge(headless))),
  )

describe("a Ready screen has its views", () => {
  it.effect("an immediate commit whose page view cannot be had is a failure, with its cause", () =>
    Effect.gen(function* () {
      const screen = yield* withMissingView("feed", "/", (router) =>
        Effect.gen(function* () {
          yield* router.navigate("/feed")
          yield* Effect.sleep("30 millis")
          return router.snapshot().screen
        }),
      )
      expect(screen).toMatchObject({
        _tag: "Failed",
        routeId: "feed",
        error: { _tag: "ViewUnavailable", routeId: "feed" },
      })
      expect(screen._tag === "Failed" && screen.error._tag === "ViewUnavailable" && screen.error.cause).toBeInstanceOf(
        Error,
      )
    }),
  )
  it.effect("a reload whose page view cannot be had is a failure too, not a Ready screen", () =>
    Effect.gen(function* () {
      // Started there: a navigation to it would be held at its origin instead.
      const screen = yield* withMissingView("member", "/team/member", (router) =>
        Effect.gen(function* () {
          yield* router.reload
          yield* Effect.sleep("30 millis")
          return router.snapshot().screen
        }),
      )
      expect(screen).toMatchObject({ _tag: "Failed", routeId: "member", error: { _tag: "ViewUnavailable" } })
    }),
  )
  it.effect("a layout whose view cannot be had stands aside: the screen is Ready", () =>
    Effect.gen(function* () {
      const screen = yield* withMissingView("team", "/team/member", (router) =>
        Effect.gen(function* () {
          yield* router.reload
          yield* Effect.sleep("30 millis")
          return router.snapshot().screen
        }),
      )
      expect(screen).toMatchObject({ _tag: "Ready", routeId: "member" })
    }),
  )
})
