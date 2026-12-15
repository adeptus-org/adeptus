import * as ActionState from "../../src/core/router/actions/ActionState"
// An action's run, from its pending on.
import { Deferred, Effect, Fiber, Layer, Schema, SchemaGetter } from "effect"
import { expect, it } from "vitest"
import { Route, Router } from "../../src"
import * as Navigation from "../../src/navigation"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

const services = Layer.mergeAll(layerMemory, Navigation.layerMemory("https://app.test/"))

it("takes a run out of pending when it is interrupted while its input decodes", () =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const decoding = yield* Deferred.make<void>()
        const never = yield* Deferred.make<string>()
        let ran = false
        // An input schema that waits: the run is interrupted before the action runs.
        const Slow = Schema.String.pipe(
          Schema.decodeTo(Schema.String, {
            decode: SchemaGetter.transformEffect((value: string) =>
              Effect.andThen(Deferred.succeed(decoding, undefined), Effect.as(Deferred.await(never), value)),
            ),
            encode: SchemaGetter.transform((value: string) => value),
          }),
        )
        const page = Route.define({
          id: "page",
          load: () => Effect.succeed(0),
          actions: ({ action }) => ({
            save: action({
              input: Schema.Struct({ title: Slow }),
              run: () => Effect.sync(() => (ran = true)),
            }),
          }),
        })
        const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: page }]) })
        yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Ready"))
        const button = { button: "save" }
        const form = new FormData()
        form.set("intent", "save")
        form.set("title", "t")
        const sent = yield* Effect.forkChild(router.submit("/", form, button))
        yield* Deferred.await(decoding)
        expect(ActionState.of(router.snapshot(), button)?.status).toBe("pending")
        yield* Fiber.interrupt(sent)
        expect(ActionState.of(router.snapshot(), button)).toBeNull()
        expect(router.snapshot().actions["/#save"]).toBeUndefined()
        expect(ran).toBe(false)
      }).pipe(Effect.scoped, Effect.provide(services)),
      headless,
    ),
  ))

it("keeps no element in the page's summary of an intent", () =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const page = Route.define({
          id: "page",
          load: () => Effect.succeed(0),
          actions: ({ action }) => ({ save: action({ run: () => Effect.void }) }),
        })
        const other = Route.define({ id: "other", load: () => Effect.succeed(1) })
        const router = yield* Router.make({
          routes: Route.tree([
            { path: "/", route: page },
            { path: "/other", route: other },
          ]),
        })
        yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Ready"))
        const form = new FormData()
        form.set("intent", "save")
        yield* router.submit("/", form, { button: "save" })
        yield* router.navigate("/other")
        expect(router.snapshot().runs).toEqual([])
        expect(router.snapshot().actions["/#save"]?.source).toBeNull()
      }).pipe(Effect.scoped, Effect.provide(services)),
      headless,
    ),
  ))
