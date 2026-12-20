// An action's optimistic change is shown over the data on screen (the page and the
// layouts of its key), as `useOptimistic` does: the store never holds it.
import {
  Boolean as Bool,
  Data,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Schedule,
  Schema,
  SubscriptionRef,
} from "effect"
import type { Scope } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Query, ReadyScreen, Route, Router, Session } from "../../src"
import type { AnyRoute, RouterService } from "../../src"
import { Store } from "../../src/advanced"
import * as Navigation from "../../src/navigation"
import { layerMemory } from "../support/defaults"
import { testCache } from "../support/defaults"
import { drawsNothing, headless, type Drawing } from "../support/headless"

class Refused extends Data.TaggedError("Refused")<{}> {}
class NotYet extends Data.TaggedError("NotYet")<{}> {}

/** Waits until the screen reaches a state, for a while. */
const until = (ready: () => boolean) =>
  Effect.suspend(() =>
    Bool.match(ready(), { onTrue: () => Effect.void, onFalse: () => Effect.fail(new NotYet()) }),
  ).pipe(Effect.retry({ schedule: Schedule.spaced("2 millis"), times: 400 }), Effect.orDie)

/** A server holding one total, whose actions wait for a gate the test opens, and
 * whose loads wait too while the test holds them. */
const fixture = Effect.gen(function* () {
  const server = { total: 1 }
  const gates: Array<{ readonly gate: Deferred.Deferred<void>; readonly refuse: boolean }> = []
  const held: { loads: Option.Option<Deferred.Deferred<void>> } = { loads: Option.none() }
  const total = Query.define("optimism/total", {
    success: Schema.Number,
    staleTime: "1 hour",
    fetch: () =>
      Effect.andThen(
        Effect.forEach(Option.toArray(held.loads), Deferred.await, { discard: true }),
        Effect.sync(() => server.total),
      ),
  })
  const step = (n: number, apply: (total: number) => number) =>
    Effect.gen(function* () {
      const { gate, refuse } = gates[n]!
      yield* Deferred.await(gate)
      if (refuse) return yield* new Refused()
      server.total = apply(server.total)
    })
  const input = Schema.Struct({ n: Schema.FiniteFromString })
  const shell = Route.define({ id: "shell", query: () => Route.query(total, {}) })
  const page = Route.define({
    id: "page",
    query: () => Route.query(total, {}),
    actions: ({ action }) => ({
      add: action({ input, optimistic: ({ data }) => data + 1, run: ({ input }) => step(input.n, (t) => t + 1) }),
      times: action({ input, optimistic: ({ data }) => data * 10, run: ({ input }) => step(input.n, (t) => t * 10) }),
    }),
  })
  const more = Route.define({ id: "more", query: () => Route.query(total, {}) })
  const memory = yield* Navigation.makeMemory("https://app.test/total")
  const router = yield* Router.make({
    routes: Route.tree([{ path: "/total", layout: shell, index: page, children: [{ path: "more", route: more }] }]),
  }).pipe(Effect.provideService(Navigation.Navigation, memory.backend))
  yield* until(() => router.snapshot().screen._tag === "Ready")
  /** Sends an action, whose run waits for its own gate. */
  const send = (intent: "add" | "times", refuse: boolean) =>
    Effect.gen(function* () {
      const n = gates.length
      gates.push({ gate: yield* Deferred.make<void>(), refuse })
      const fiber = yield* Effect.forkChild(Effect.exit(router.act(page, intent, "/total", { n: String(n) })))
      return { fiber, release: Deferred.succeed(gates[n]!.gate, undefined) }
    })
  /** Holds every load from now until the effect it gives runs. */
  const holdLoads = Effect.map(Deferred.make<void>(), (gate) => {
    held.loads = Option.some(gate)
    return Effect.andThen(
      Effect.sync(() => {
        held.loads = Option.none()
      }),
      Deferred.succeed(gate, undefined),
    )
  })
  return { server, router, send, holdLoads, key: yield* total.keyOfEffect({}) }
})

/** What the page and its layout show. */
const shown = (router: RouterService<AnyRoute>) =>
  Option.getOrUndefined(
    Option.map(Option.liftPredicate(router.snapshot().screen, Schema.is(ReadyScreen)), (screen) => ({
      page: screen.data,
      layout: screen.layouts[0]?.data,
    })),
  )

const run = <A>(
  program: Effect.Effect<A, unknown, Store.Store | Store.Ports | Session.SessionIdentity | Drawing | Scope.Scope>,
) => Effect.scoped(program).pipe(Effect.provide(Layer.mergeAll(layerMemory, headless)))

describe("an optimistic change on screen", () => {
  it.live(
    "is shown on the page and the layout of its key, never written to the store, and stays once saved until the reload replaces it",
    () =>
      run(
        Effect.gen(function* () {
          const { router, send, holdLoads, key, server } = yield* fixture
          const store = yield* Store.Store
          expect(shown(router)).toEqual({ page: 1, layout: 1 })
          const add = yield* send("add", false)
          yield* until(() => shown(router)?.page === 2)
          expect(shown(router)).toEqual({ page: 2, layout: 2 })
          expect(Option.getOrNull(store.peek(key))?.data).toBe(1)
          const screenId = router.snapshot().screen.screenId
          // Saved, while the reload that follows is held: the change stays shown.
          const release = yield* holdLoads
          yield* add.release
          expect(Exit.isSuccess(yield* Fiber.join(add.fiber))).toBe(true)
          expect(server.total).toBe(2)
          expect(shown(router)).toEqual({ page: 2, layout: 2 })
          // The server says otherwise by the time it answers: what it says replaces the change.
          server.total = 7
          yield* release
          yield* until(() => shown(router)?.page === 7)
          expect(shown(router)).toEqual({ page: 7, layout: 7 })
          // Drawn in place: the same screen all along.
          expect(router.snapshot().screen.screenId).toBe(screenId)
        }),
      ),
  )

  it.live("is taken back from the page and the layout when the action fails", () =>
    run(
      Effect.gen(function* () {
        const { router, send } = yield* fixture
        const add = yield* send("add", true)
        yield* until(() => shown(router)?.page === 2)
        yield* add.release
        expect(Exit.isFailure(yield* Fiber.join(add.fiber))).toBe(true)
        expect(shown(router)).toEqual({ page: 1, layout: 1 })
      }),
    ),
  )

  it.live("is taken back when the action is interrupted", () =>
    run(
      Effect.gen(function* () {
        const { router, send } = yield* fixture
        const add = yield* send("add", false)
        yield* until(() => shown(router)?.page === 2)
        yield* Fiber.interrupt(add.fiber)
        yield* until(() => shown(router)?.page === 1)
        expect(shown(router)).toEqual({ page: 1, layout: 1 })
        expect(router.snapshot().actions["/total#add"]?.status).not.toBe("pending")
      }),
    ),
  )

  it.live("never takes back a newer load that reached the screen meanwhile", () =>
    run(
      Effect.gen(function* () {
        const { router, send, server, key } = yield* fixture
        const store = yield* Store.Store
        const add = yield* send("add", true)
        yield* until(() => shown(router)?.page === 2)
        server.total = 5
        yield* store.expire([key])
        yield* until(() => shown(router)?.page === 5)
        yield* add.release
        expect(Exit.isFailure(yield* Fiber.join(add.fiber))).toBe(true)
        yield* Effect.sleep("10 millis")
        expect(shown(router)).toEqual({ page: 5, layout: 5 })
      }),
    ),
  )

  it.live("taken back alone, leaves the others shown over the same base, in the order they were made", () =>
    run(
      Effect.gen(function* () {
        const { router, send } = yield* fixture
        const add = yield* send("add", true)
        yield* until(() => shown(router)?.page === 2)
        const times = yield* send("times", false)
        yield* until(() => shown(router)?.page === 20)
        // The first is refused: the second is shown over what the screen showed before both.
        yield* add.release
        expect(Exit.isFailure(yield* Fiber.join(add.fiber))).toBe(true)
        expect(shown(router)).toEqual({ page: 10, layout: 10 })
        yield* times.release
        expect(Exit.isSuccess(yield* Fiber.join(times.fiber))).toBe(true)
        yield* until(() => shown(router)?.page === 10)
      }),
    ),
  )

  it.live("is shown on a screen drawn while it is pending, over the same data, and taken back there", () =>
    run(
      Effect.gen(function* () {
        const { router, send } = yield* fixture
        const add = yield* send("add", true)
        yield* until(() => shown(router)?.page === 2)
        yield* router.navigate("/total/more")
        expect(router.snapshot().screen.routeId).toBe("more")
        yield* until(() => shown(router)?.page === 2)
        expect(shown(router)).toEqual({ page: 2, layout: 2 })
        yield* add.release
        expect(Exit.isFailure(yield* Fiber.join(add.fiber))).toBe(true)
        expect(shown(router)).toEqual({ page: 1, layout: 1 })
      }),
    ),
  )

  it.live("is never carried into another session, nor taken back there", () =>
    Effect.gen(function* () {
      const user = yield* SubscriptionRef.make("alice")
      const entered = yield* Deferred.make<void>()
      const total = Route.define({
        id: "total",
        load: { key: () => "total", run: () => Effect.succeed(1) },
        actions: ({ action }) => ({
          add: action({
            optimistic: ({ data }) => data + 1,
            run: () => Effect.andThen(Deferred.succeed(entered, undefined), Effect.never),
          }),
        }),
      })
      const memory = yield* Navigation.makeMemory("https://app.test/")
      const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: total }]) }).pipe(
        Effect.provideService(Navigation.Navigation, memory.backend),
        Effect.provide(Layer.merge(Session.fromRef(user), drawsNothing)),
      )
      yield* router.firstScreen
      yield* Effect.forkChild(Effect.exit(router.act(total, "add", "/")))
      yield* Deferred.await(entered)
      yield* until(() => shown(router)?.page === 2)
      // Another session draws its own data: the change pending in the one before is not its own.
      yield* SubscriptionRef.set(user, "bob")
      yield* until(() => router.snapshot().screen._tag === "Ready" && shown(router)?.page === 1)
      yield* Effect.sleep("20 millis")
      expect(shown(router)?.page).toBe(1)
    }).pipe(Effect.provide(Store.layer.pipe(Layer.provideMerge(testCache)))),
  )

  it.live("over nothing on screen shows nothing, and the action still runs", () =>
    run(
      Effect.gen(function* () {
        const { router, send } = yield* fixture
        yield* router.navigate("/elsewhere").pipe(Effect.exit)
        const add = yield* send("add", false)
        yield* add.release
        expect(Exit.isSuccess(yield* Fiber.join(add.fiber))).toBe(true)
      }),
    ),
  )
})
