import * as ActionState from "../../src/core/router/actions/ActionState"
import { Deferred, Effect, Exit, Fiber, Layer, Schema } from "effect"
import { expect, it } from "vitest"
import { Route, Router } from "../../src"
import * as Navigation from "../../src/navigation"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

class Refused extends Schema.TaggedError<Refused>()("Refused", {}) {}

it("keeps a state for each source of one intent, and the latest run of one source", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      // Each run waits for its own gate, and fails when told to.
      const gates: Array<{ readonly gate: Deferred.Deferred<void>; readonly fail: boolean }> = []
      let favorite = false
      const item = Route.define({
        id: "item",
        load: () => Effect.sync(() => ({ favorite })),
        actions: ({ action }) => ({
          favorite: action({
            optimistic: ({ data }) => ({ favorite: !data.favorite }),
            run: ({ formData }) =>
              Effect.gen(function* () {
                const gate = gates[Number(formData.get("n"))]!
                yield* Deferred.await(gate.gate)
                if (gate.fail) return yield* new Refused()
                favorite = !favorite
              }),
          }),
        }),
      })
      const memory = yield* Navigation.makeMemory("https://app.test/item")
      const router = yield* Router.make({ routes: Route.tree([{ path: "/item", route: item }]) }).pipe(
        Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)),
      )
      yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Ready"))
      const form = (n: number) => {
        const data = new FormData()
        data.set("intent", "favorite")
        data.set("n", String(n))
        return data
      }
      const send = (n: number, fail: boolean, source: object) =>
        Effect.gen(function* () {
          gates[n] = { gate: yield* Deferred.make<void>(), fail }
          const fiber = yield* Effect.forkChild(Effect.exit(router.submit("/item", form(n), source)))
          // Running: its state says so.
          yield* Effect.promise(() =>
            expect.poll(() => router.snapshot().runs.some((run) => run.input.n === String(n))).toBe(true),
          )
          return fiber
        })
      const heart = { name: "heart" }
      const toggle = { name: "toggle" }
      const seen: Array<string> = []
      const stop = ActionState.listen(router, heart, (run) => seen.push(run?.status ?? "none"))

      // Two buttons of one intent: two runs, each with its own state.
      const a = yield* send(0, true, heart)
      const b = yield* send(1, false, toggle)
      expect(ActionState.of(router.snapshot(), heart)?.status).toBe("pending")
      expect(ActionState.of(router.snapshot(), toggle)?.status).toBe("pending")
      yield* Deferred.succeed(gates[0]!.gate, undefined)
      expect(Exit.isFailure(yield* Fiber.join(a))).toBe(true)
      const failed = ActionState.of(router.snapshot(), heart)
      expect(failed?.status).toBe("error")
      expect(failed?.intent === "favorite" && failed.error?._tag).toBe("ActionFailed")
      // The other button still runs: one's failure is not the other's.
      expect((yield* ActionState.now(router, toggle))?.status).toBe("pending")
      yield* Deferred.succeed(gates[1]!.gate, undefined)
      yield* Fiber.join(b)
      expect(ActionState.of(router.snapshot(), toggle)?.status).toBe("done")
      expect(ActionState.of(router.snapshot(), heart)?.status).toBe("error")
      // The optimistic change of the one that failed is taken back; the other's stays.
      const screen = router.snapshot().screen
      expect(screen._tag === "Ready" && screen.data).toEqual({ favorite: true })

      // One button pressed twice: the second run is its state, and the first one's end
      // says nothing.
      const first = yield* send(2, true, heart)
      const second = yield* send(3, false, heart)
      yield* Deferred.succeed(gates[2]!.gate, undefined)
      yield* Fiber.join(first)
      expect(ActionState.of(router.snapshot(), heart)).toMatchObject({ status: "pending", id: expect.any(Number) })
      yield* Deferred.succeed(gates[3]!.gate, undefined)
      yield* Fiber.join(second)
      expect(ActionState.of(router.snapshot(), heart)?.status).toBe("done")
      // Told of each run: the second's pending replaced the first's, and the first's end never came.
      expect(seen).toEqual(["none", "pending", "error", "pending", "pending", "done"])
      stop()

      // A run with no source has no state of its own; the page's, by intent, is there.
      yield* Effect.exit(
        router.submit(
          "/item",
          (() => {
            gates[4] = { gate: Deferred.makeUnsafe<void>(), fail: false }
            Deferred.doneUnsafe(gates[4].gate, Exit.void)
            return form(4)
          })(),
        ),
      )
      expect(router.snapshot().runs.map((run) => run.source)).toEqual([heart, toggle])
      expect(router.snapshot().actions["/item#favorite"]?.status).toBe("done")
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerMemory, headless))),
  ))
