// @vitest-environment happy-dom
import { Cause, Effect, Layer, Scope } from "effect"
import { expect, it } from "vitest"
import { Route, Router, Session } from "../../src"
import { Store } from "../../src/advanced"
import * as Navigation from "../../src/navigation"
import { layerMemory } from "../support/defaults"
import { headless, type Drawing } from "../support/headless"
const run = <A, E>(
  effect: Effect.Effect<
    A,
    E,
    Store.Store | Store.Ports | Session.SessionIdentity | Drawing | Navigation.Navigation | Scope.Scope
  >,
) =>
  Effect.runPromise(
    effect.pipe(
      Effect.scoped,
      Effect.provide(Layer.merge(layerMemory, headless)),
      Effect.provide(Navigation.layerMemory("https://app.test/")),
    ),
  )
const fulfilled = (read: () => boolean) =>
  Effect.promise(() => expect.poll(read, { interval: 5, timeout: 400 }).toBe(true))

it("an action ending in pure interruption keeps interruption out of the application failure channel", () =>
  run(
    Effect.gen(function* () {
      const route = Route.define({
        id: "record",
        load: () => Effect.succeed("record"),
        actions: ({ action }) => ({ stop: action({ run: (): Effect.Effect<void> => Effect.interrupt }) }),
      })
      const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: route }]) })
      yield* fulfilled(() => router.snapshot().screen._tag === "Ready")
      const fields = new FormData()
      fields.set("intent", "stop")
      const result = yield* Effect.exit(router.submit("/", fields))
      expect({
        interrupted: result._tag === "Failure" && Cause.hasInterruptsOnly(result.cause),
        status: router.snapshot().actions["/#stop"]?.status,
        error: router.snapshot().actions["/#stop"]?.error?._tag,
      }).toEqual({ interrupted: true, status: undefined, error: undefined })
    }),
  ))
