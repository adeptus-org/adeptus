import * as ActionState from "../../src/core/router/actions/ActionState"
// Every run an action publishes as pending ends: a defect before its effect runs too.
import { Effect, Layer, Result } from "effect"
import { KeyValueStore } from "effect/persistence"
import { TestClock } from "effect/testing"
import { describe, expect, it } from "vitest"
import { Route, Router } from "../../src"
import * as Navigation from "../../src/navigation"
import type { RouterService, RoutesOfTree } from "../../src"
import { storeLayer } from "../support/defaults"
import { headless } from "../support/headless"

const fixture = () => {
  const counter = Route.define({
    id: "counter",
    key: () => "counter",
    load: () => Effect.succeed(0),
    actions: ({ action }) => ({
      bump: action({
        optimistic: (): number => {
          throw new Error("the app's optimistic change threw")
        },
        run: () => Effect.succeed(1),
      }),
      save: action({ run: () => Effect.succeed("saved") }),
    }),
  })
  return { routes: Route.tree([{ path: "/", route: counter }]) }
}
type R = RoutesOfTree<ReturnType<typeof fixture>["routes"]>

const run = <A>(body: (router: RouterService<R>) => Effect.Effect<A, unknown>) => {
  const f = fixture()
  const program = Effect.gen(function* () {
    yield* Effect.forkScoped(Effect.forever(Effect.andThen(TestClock.adjust("1 millis"), Effect.yieldNow)))
    const memory = yield* Navigation.makeMemory("https://app.test/")
    const router = yield* Router.make({ routes: f.routes }).pipe(
      Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)),
    )
    yield* Effect.sleep("10 millis")
    return yield* body(router)
  })
  const services = storeLayer.pipe(
    Layer.provideMerge(KeyValueStore.layerMemory),
    Layer.merge(headless),
    Layer.provideMerge(TestClock.layer()),
  )
  return Effect.runPromise(Effect.scoped(Effect.provide(program, services)))
}

describe("a run's two views, the page's and its button's", () => {
  it("change in one publication: an observer never sees them disagree", () =>
    run((router) =>
      Effect.gen(function* () {
        const button = {}
        const seen: Array<string> = []
        router.subscribe((state) => {
          const pair = `${state.actions["/#save"]?.status ?? "-"}/${ActionState.of(state, button)?.status ?? "-"}`
          if (seen.at(-1) !== pair) seen.push(pair)
        })
        const data = new FormData()
        data.set("intent", "save")
        yield* router.submit("/", data, button)
        expect(seen).toEqual(["pending/pending", "done/done"])
      }),
    ))
})

describe("an action whose optimistic change throws", () => {
  it("ends as an error, for the page and for the button that sent it", () =>
    run((router) =>
      Effect.gen(function* () {
        const button = {}
        const data = new FormData()
        data.set("intent", "bump")
        const exit = yield* Effect.exit(router.submit("/", data, button))
        expect(exit._tag).toBe("Failure")
        expect(router.snapshot().actions["/#bump"]).toMatchObject({ status: "error", error: { _tag: "ActionDefect" } })
        expect(ActionState.of(router.snapshot(), button)).toMatchObject({ status: "error" })
        const screen = router.snapshot().screen
        expect(screen._tag === "Ready" ? screen.data : screen._tag).toBe(0)
      }),
    ))
})

describe("an action saved, whose drawing of done fails", () => {
  it("stays done: the drawing's failure is the renderer's, not a failure to save", () =>
    run((router) =>
      Effect.gen(function* () {
        const button = {}
        router.subscribeRenderer((state) =>
          state.actions["/#save"]?.status === "done"
            ? Result.fail(new Error("the renderer broke drawing done"))
            : Result.succeed(undefined),
        )
        const data = new FormData()
        data.set("intent", "save")
        const exit = yield* Effect.exit(router.submit("/", data, button))
        expect(exit._tag).toBe("Failure")
        expect(router.snapshot().actions["/#save"]).toMatchObject({ status: "done", error: null })
        expect(ActionState.of(router.snapshot(), button)).toMatchObject({ status: "done" })
      }),
    ))
})
