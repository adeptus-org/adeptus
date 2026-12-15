import { Deferred, Effect, Fiber, Layer } from "effect"
import { expect, it } from "vitest"
import { Route, Router } from "../../src"
import { Renderer } from "../../src/advanced"
import * as Navigation from "../../src/navigation"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

const platform = (path: string) =>
  Layer.mergeAll(layerMemory, headless, Navigation.layerMemory(new URL(path, "https://app.test").href))

it("ends the screen's work when distinct sequences of layout keys contain the same separator", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const outer = Route.define({
        id: "outer",
        key: ({ url }) => (url.search === "?old" ? "a\nb" : "a"),
        load: () => Effect.succeed("outer"),
      })
      const inner = Route.define({
        id: "inner",
        key: ({ url }) => (url.search === "?old" ? "c" : "b\nc"),
        load: () => Effect.succeed("inner"),
      })
      const page = Route.define({ id: "page", key: () => "page", load: () => Effect.succeed("page") })
      const routes = Route.tree([
        { path: "/outer", layout: outer, children: [{ path: "inner", layout: inner, index: page }] },
      ])
      const router = yield* Router.make({ routes })
      yield* router.firstScreen
      const previous = router.snapshot().screen
      const work = yield* router.forScreen(Effect.never)
      yield* router.navigate("/outer/inner?new")
      const next = router.snapshot().screen
      expect(next).toMatchObject({ _tag: "Ready", layouts: [{ key: "a" }, { key: "b\nc" }] })
      expect(next.screenId).not.toBe(previous.screenId)
      expect((yield* Fiber.await(work))._tag).toBe("Failure")
    }).pipe(Effect.scoped, Effect.provide(platform("/outer/inner?old"))),
  ))

it("ignores a renderer's delayed apply after another page replaces the loading screen", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const loaded = yield* Deferred.make<string>()
      const pending = yield* Deferred.make<Effect.Effect<void>>()
      const home = Route.define({ id: "home", load: () => Effect.succeed("home") })
      const slow = Route.define({ id: "slow", commit: "immediate", load: () => Deferred.await(loaded) })
      const fresh = Route.define({ id: "fresh", load: () => Effect.succeed(42) })
      const routes = Route.tree([
        { path: "/", route: home },
        { path: "/slow", route: slow },
        { path: "/fresh", route: fresh },
      ])
      const renderer = Renderer.Renderer.of({
        prepare: () => Effect.void,
        show: (change, apply) =>
          change.cause === "arrived" ? Effect.andThen(Deferred.succeed(pending, apply), Effect.never) : apply,
      })
      const router = yield* Router.make({ routes }).pipe(Effect.provideService(Renderer.Renderer, renderer))
      yield* router.firstScreen
      yield* router.navigate("/slow")
      expect(router.snapshot().screen._tag).toBe("Loading")
      yield* Deferred.succeed(loaded, "slow")
      const apply = yield* Deferred.await(pending)
      yield* router.navigate("/fresh")
      const committed = router.snapshot().screen
      expect(committed).toMatchObject({ _tag: "Ready", routeId: "fresh", data: 42 })
      yield* apply
      expect(router.snapshot().screen).toBe(committed)
    }).pipe(Effect.scoped, Effect.provide(platform("/"))),
  ))
