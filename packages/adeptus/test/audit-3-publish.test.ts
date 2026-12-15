// From the third Effect audit (route-query c4ca881, effect 4.2.0): a change to the
// router's state was made and drawn in two steps. A fiber that yielded between them
// (the runtime makes one yield every so many operations) could draw its state after a
// newer one was drawn, and leave the screen behind the state.
import { Effect, Fiber, Layer, Option, References } from "effect"
import { expect, it } from "vitest"
import { Route, Router } from "../src"
import { Store } from "../src/advanced"
import * as Navigation from "../src/navigation"
import { layerMemory } from "./support/defaults"
import { headless } from "./support/headless"

const app = Layer.merge(layerMemory, Navigation.layerMemory("https://example.test/"))

const page = Route.define({
  id: "page",
  load: () => Effect.void,
  actions: ({ action }) => ({
    a: action({ run: () => Effect.void }),
    b: action({ run: () => Effect.yieldNow }),
    c: action({ run: () => Effect.andThen(Effect.yieldNow, Effect.yieldNow) }),
  }),
})

/** Runs the actions at once, with fibers that yield every `budget` operations, and
 * counts the draws that were handed a state that was no longer the router's. */
const staleDraws = (budget: number) =>
  Effect.gen(function*() {
    const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: page }]) })
    yield* router.firstScreen
    let stale = 0
    let last: unknown
    router.subscribe((state) => {
      last = state
      if (state !== router.snapshot()) stale++
    })
    const runs = yield* Effect.forEach(
      ["a", "b", "c", "a", "b", "c"] as const,
      (intent) => Effect.forkChild(router.act(page, intent, "/")),
    )
    yield* Effect.forEach(runs, Fiber.join, { discard: true })
    yield* Effect.repeat(Effect.yieldNow, { times: 50 })
    const behind = last !== router.snapshot()
    // A refresh may interrupt a producer as it acquires a commit permit. The next
    // explicit expiry must still be able to take all permits and finish.
    const store = yield* Store.Store
    const expired = yield* store.expire(["page"]).pipe(Effect.timeoutOption("2 seconds"))
    expect(Option.isSome(expired), `expiry stalled at scheduler budget ${budget}`).toBe(true)
    return { stale, behind }
  }).pipe(Effect.scoped, Effect.provide(app), Effect.provideService(References.MaxOpsBeforeYield, budget))

it("a state is drawn only while it is the router's, whenever a fiber yields", async () => {
  const wrong: Array<number> = []
  for (let budget = 1; budget <= 400; budget++) {
    const { stale, behind } = await Effect.runPromise(Effect.provide(staleDraws(budget), headless))
    if (stale > 0 || behind) wrong.push(budget)
  }
  expect(wrong).toEqual([])
}, 60_000)
