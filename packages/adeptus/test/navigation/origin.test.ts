import { Effect, Fiber, Layer, Schema } from "effect"
import { expect, it } from "vitest"
import { Route, Router } from "../../src"
import * as Navigation from "../../src/navigation"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

class Missing extends Schema.TaggedError<Missing>()("Missing", {}) {}

it("publishes the phases of a navigation from where it started", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      let open: () => void = () => undefined
      const gate = new Promise<void>((resolve) => (open = resolve))
      const home = Route.define({ id: "home", load: () => Effect.succeed("home") })
      const slow = Route.define({
        id: "slow",
        load: () =>
          Effect.as(
            Effect.promise(() => gate),
            "slow",
          ),
      })
      const broken = Route.define({ id: "broken", load: () => Effect.fail(new Missing()) })
      const router = yield* Router.make({
        routes: Route.tree([
          { path: "/", route: home },
          { path: "/slow", route: slow },
          { path: "/broken", route: broken },
        ]),
      })
      yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Ready"))

      const phases: Array<string> = []
      router.subscribe((state) => {
        const said = state.origin ? `${state.origin.phase} ${state.origin.href}` : "none"
        if (phases.at(-1) !== said) phases.push(said)
      })
      const going = yield* Effect.forkChild(router.navigate("/slow"))
      yield* Effect.promise(() => expect.poll(() => router.snapshot().origin?.phase).toBe("pending"))
      open()
      yield* Fiber.join(going)
      expect(phases).toEqual(["pending /slow", "committing /slow", "none"])

      // Failed at its origin: the screen stays, and the failure is the origin's.
      yield* Effect.exit(router.navigate("/broken"))
      expect(router.snapshot().screen.routeId).toBe("slow")
      expect(router.snapshot().origin).toMatchObject({ phase: "failed", href: "/broken" })
      expect(router.snapshot().origin?.error?._tag).toBe("LoadFailed")
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.merge(layerMemory, headless)),
      Effect.provide(Navigation.layerMemory("https://app.test/")),
    ),
  ))
