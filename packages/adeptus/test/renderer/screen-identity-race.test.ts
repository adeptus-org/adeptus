import { Boolean as Bool, Deferred, Effect, Exit, Fiber, Layer, Schema } from "effect"
import { expect, it } from "vitest"
import { Inspector, Journal, Route, Router } from "../../src"
import { Renderer } from "../../src/advanced"
import * as Navigation from "../../src/navigation"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

const capture = (journal: Journal.Kept) =>
  Layer.merge(
    Layer.succeed(Journal.RouterJournal, journal),
    Layer.succeed(Inspector.RouterInspector, {
      enabled: true,
      measurements: Inspector.measurements,
      attach: () => Effect.void,
      attachPainter: () => Effect.void,
    }),
  )

it("does not revive a retired screen when a query change was decided before another screen appeared", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const list = Route.define({
        id: "list",
        search: Schema.Struct({ q: Schema.optionalKey(Schema.String) }),
        key: () => "list",
        load: () => Effect.succeed("list"),
      })
      const other = Route.define({ id: "other", load: () => Effect.succeed("other") })
      const routes = Route.tree([
        { path: "/list", route: list },
        { path: "/other", route: other },
      ])
      const memory = yield* Navigation.makeMemory("https://app.test/list")
      const journal = yield* Journal.make()
      const drawingOther = yield* Deferred.make<void>()
      const queryDecided = yield* Deferred.make<void>()
      const resumeQuery = yield* Deferred.make<void>()

      // The history has committed /other but its renderer still shows the original list.
      const renderer = Renderer.Renderer.of({
        prepare: () => Effect.void,
        show: ({ to }, apply) =>
          Bool.match(to.routeId === other.id, {
            onTrue: () =>
              Effect.andThen(
                Deferred.succeed(drawingOther, undefined),
                Effect.andThen(Deferred.await(queryDecided), apply),
              ),
            onFalse: () => apply,
          }),
      })
      // Hold the second decision until the first renderer has published /other.
      const history = Navigation.Navigation.of({
        ...memory.backend,
        listen: (handler) =>
          memory.backend.listen({
            ...handler,
            decide: (request) =>
              handler
                .decide(request)
                .pipe(
                  Effect.tap(() =>
                    Effect.when(
                      Effect.andThen(Deferred.succeed(queryDecided, undefined), Deferred.await(resumeQuery)),
                      Effect.succeed(request.url.search === "?q=x"),
                    ),
                  ),
                ),
          }),
      })
      const router = yield* Router.make({ routes }).pipe(
        Effect.provideService(Navigation.Navigation, history),
        Effect.provideService(Renderer.Renderer, renderer),
        Effect.provide(capture(journal)),
      )
      yield* router.firstScreen
      const original = router.snapshot().screen
      const work = yield* router.forScreen(Effect.never)
      const first = yield* Effect.forkScoped(router.navigate("/other"))
      yield* Deferred.await(drawingOther)
      const second = yield* Effect.forkScoped(router.navigate("/list?q=x"))
      yield* Fiber.join(first)
      const middle = router.snapshot().screen
      expect(middle).toMatchObject({ _tag: "Ready", routeId: "other" })
      expect(middle.screenId).toBeGreaterThan(original.screenId)
      expect(Exit.hasInterrupts(yield* Fiber.await(work))).toBe(true)

      yield* Deferred.succeed(resumeQuery, undefined)
      yield* Fiber.join(second)
      const latest = router.snapshot().screen
      expect(latest).toMatchObject({ _tag: "Ready", routeId: "list", href: "/list?q=x", search: { q: "x" } })
      expect(latest.screenId).toBeGreaterThan(middle.screenId)
      expect((yield* journal.events).filter((event) => event._tag === "ScreenIdentityRecorded")).toMatchObject([
        { reason: "initial", screenId: original.screenId },
        { reason: "route-changed", previousScreenId: original.screenId, screenId: middle.screenId },
        {
          reason: "route-changed",
          previousScreenId: middle.screenId,
          screenId: latest.screenId,
          previousRoute: "other",
          nextRoute: "list",
        },
      ])
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerMemory, headless))),
  ))

it("omits a superseded renderer's delayed publication from the identity trace", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const journal = yield* Journal.make()
      const drawing = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const renderer = Renderer.Renderer.of({
        prepare: () => Effect.void,
        show: ({ to }, apply) =>
          Bool.match(to.routeId === "slow", {
            onTrue: () =>
              Effect.andThen(Deferred.succeed(drawing, undefined), Effect.andThen(Deferred.await(release), apply)),
            onFalse: () => apply,
          }),
      })
      const routes = Route.tree(
        ["home", "slow", "fast"].map((id) => ({
          path: `/${id}`,
          route: Route.define({ id, load: () => Effect.succeed(id) }),
        })),
      )
      const router = yield* Router.make({ routes }).pipe(
        Effect.provideService(Renderer.Renderer, renderer),
        Effect.provide(capture(journal)),
      )
      yield* router.firstScreen
      const slow = yield* Effect.forkScoped(router.navigate("/slow"))
      yield* Deferred.await(drawing)
      yield* router.navigate("/fast")
      yield* Deferred.succeed(release, undefined)
      yield* Fiber.await(slow)
      const events = yield* journal.events
      expect(events).toContainEqual(
        expect.objectContaining({ _tag: "NavigationEnded", navigation: 2, outcome: "superseded" }),
      )
      expect(events.filter((event) => event._tag === "ScreenIdentityRecorded")).toMatchObject([
        { navigation: 1, nextRoute: "home" },
        { navigation: 3, previousRoute: "home", nextRoute: "fast" },
      ])
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.mergeAll(layerMemory, headless, Navigation.layerMemory("https://app.test/home"))),
    ),
  ))
