// A query built from others (its fetcher gets them), and a load that reads queries:
// the store knows what each was built from, so a change to a part reaches them.
import { Effect, Fiber, Layer, Option, PubSub, Schedule, Schema, Scope } from "effect"
import type { Duration } from "effect"
import { TestClock } from "effect/testing"
import { describe, expect, it } from "@effect/vitest"
import { Query, Route, Router, Session } from "../../src"
import { Store } from "../../src/advanced"
import { expiredAtOf } from "../../src/core/cache/Invalidation"
import { LoadAttempt } from "../../src/core/store/LoadAttempt"
import { fromPorts } from "../../src/core/store/Store"
import * as Navigation from "../../src/navigation"
import { layerMemory } from "../support/defaults"
import { headless, type Drawing } from "../support/headless"

function api() {
  const counts = { project: 0, owner: 0, composite: 0 }
  const owners = new Map([["atlas", "Lucía"]])
  class ProjectById extends Query.Service<ProjectById>()("test/deps/ProjectById", {
    args: { id: Schema.String },
    success: Schema.Struct({ id: Schema.String, artwork: Schema.String }),
    staleTime: "5 seconds",
  }) {
    static readonly layer = this.toLayer(({ id }) => Effect.sync(() => (counts.project++, { id, artwork: "atlas" })))
  }
  class OwnerOf extends Query.Service<OwnerOf>()("test/deps/OwnerOf", {
    args: { artwork: Schema.String },
    success: Schema.String,
    staleTime: "1 minute",
  }) {
    static readonly layer = this.toLayer(({ artwork }) =>
      Effect.sync(() => (counts.owner++, owners.get(artwork) ?? "nobody")),
    )
  }
  // Built from the two: its own staleTime is longer than the project's.
  class ProjectWithOwner extends Query.Service<ProjectWithOwner>()("test/deps/ProjectWithOwner", {
    args: { id: Schema.String },
    success: Schema.Struct({ id: Schema.String, owner: Schema.String }),
    staleTime: "1 minute",
  }) {
    static readonly layer = this.toLayer(({ id }) =>
      Effect.gen(function* () {
        counts.composite++
        const project = yield* ProjectById.get({ id })
        const owner = yield* OwnerOf.get({ artwork: project.artwork })
        return { id, owner }
      }).pipe(Effect.orDie),
    )
  }
  const parts = Layer.mergeAll(ProjectById.layer, OwnerOf.layer)
  const layer = Layer.provideMerge(ProjectWithOwner.layer, parts)
  return { counts, owners, OwnerOf, ProjectById, ProjectWithOwner, layer }
}

/** What a test's body may ask for: the router's services and the api's queries. */
type Provided =
  | Scope.Scope
  | Store.Store
  | Store.Ports
  | Session.SessionIdentity
  | Drawing
  | Layer.Success<ReturnType<typeof api>["layer"]>

const ticking = <A>(a: ReturnType<typeof api>, body: Effect.Effect<A, unknown, Provided>) =>
  Effect.gen(function* () {
    yield* Effect.forkScoped(Effect.forever(Effect.andThen(TestClock.adjust("1 millis"), Effect.yieldNow)))
    return yield* body
  }).pipe(Effect.provide(Layer.mergeAll(layerMemory, headless, a.layer)))

// A ticker drives the TestClock a millisecond at a time: seconds of it are thousands of
// rounds of CPU work, which a loaded machine stretches.
describe("what an entry was built from", { timeout: 30_000 }, () => {
  it.effect(
    "a part made old makes the query built from it old: the next read builds it again, and asks only for what changed",
    () =>
      Effect.gen(function* () {
        const a = api()
        yield* ticking(
          a,
          Effect.gen(function* () {
            expect(yield* a.ProjectWithOwner.get({ id: "1" })).toEqual({ id: "1", owner: "Lucía" })
            a.owners.set("atlas", "Tomás")
            yield* a.OwnerOf.invalidate({ artwork: "atlas" })
            yield* Effect.sleep("10 millis")
            expect(yield* a.ProjectWithOwner.get({ id: "1" })).toEqual({ id: "1", owner: "Tomás" })
            expect(a.counts).toEqual({ project: 1, owner: 2, composite: 2 })
          }),
        )
      }),
  )

  it.effect("a part written by the app (store.set) reaches it too", () =>
    Effect.gen(function* () {
      const a = api()
      yield* ticking(
        a,
        Effect.gen(function* () {
          const store = yield* Store.Store
          yield* a.ProjectWithOwner.get({ id: "1" })
          yield* store.set(Store.key(a.OwnerOf.keyOf({ artwork: "atlas" })!, Schema.String), "Julia")
          yield* Effect.sleep("10 millis")
          expect(yield* a.ProjectWithOwner.get({ id: "1" })).toEqual({ id: "1", owner: "Julia" })
        }),
      )
    }),
  )

  it.effect("is fresh for no longer than its parts, whatever its own staleTime", () =>
    Effect.gen(function* () {
      const a = api()
      yield* ticking(
        a,
        Effect.gen(function* () {
          yield* a.ProjectWithOwner.get({ id: "1" })
          yield* Effect.sleep("3 seconds")
          yield* a.ProjectWithOwner.get({ id: "1" })
          expect(a.counts.composite).toBe(1)
          yield* Effect.sleep("3 seconds")
          // Past the project's 5 seconds: built again, the project asked again, the owner from memory.
          yield* a.ProjectWithOwner.get({ id: "1" })
          expect(a.counts).toEqual({ project: 2, owner: 1, composite: 2 })
        }),
      )
    }),
  )

  it.effect("its own load asking a stale part again is no news to it: built once", () =>
    Effect.gen(function* () {
      const a = api()
      yield* ticking(
        a,
        Effect.gen(function* () {
          yield* a.ProjectById.get({ id: "1" })
          yield* Effect.sleep("6 seconds")
          // The project is stale: the composite's load asks it again, and that write is its own.
          yield* a.ProjectWithOwner.get({ id: "1" })
          yield* Effect.sleep("10 millis")
          yield* a.ProjectWithOwner.get({ id: "1" })
          expect(a.counts.composite).toBe(1)
        }),
      )
    }),
  )

  it.effect("a screen that shows it is drawn again in place when a part changes", () =>
    Effect.gen(function* () {
      const a = api()
      const page = Route.define({
        id: "p",
        params: Schema.Struct({ id: Schema.String }),
        query: ({ params }) => Route.query(a.ProjectWithOwner, { id: params.id }),
      })
      yield* ticking(
        a,
        Effect.gen(function* () {
          const memory = yield* Navigation.makeMemory("https://app.test/p/1")
          const router = yield* Router.make({ routes: Route.tree([{ path: "/p/:id", route: page }]) }).pipe(
            Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)),
          )
          yield* router.firstScreen
          const before = router.snapshot().screen
          a.owners.set("atlas", "Tomás")
          yield* a.OwnerOf.invalidate({ artwork: "atlas" })
          yield* Effect.sleep("20 millis")
          const after = router.snapshot().screen
          expect(after._tag === "Ready" && after.data).toEqual({ id: "1", owner: "Tomás" })
          expect(after.screenId).toBe(before.screenId)
        }),
      )
    }),
  )

  it.effect("an invalidate never takes the load that was running as its answer", () =>
    Effect.gen(function* () {
      const Slow = Query.define("test/deps/Slow", {
        success: Schema.String,
        fetch: () => Effect.as(Effect.sleep("1 second"), "slow"),
      })
      yield* ticking(
        api(),
        Effect.gen(function* () {
          const told = yield* Effect.flatMap(fromPorts, (store) => store.expirations)
          yield* Effect.forkChild(Slow.get({}))
          yield* Effect.sleep("10 millis")
          yield* Slow.invalidate({})
          const events = yield* PubSub.takeUpTo(told, Number.POSITIVE_INFINITY)
          expect(events.map((event) => [event.cause, expiredAtOf(event)?.loading])).toEqual([["explicit", undefined]])
        }),
      )
    }),
  )

  describe.each(["never fresh", "no-store"] as const)("over a part that is %s", (log) => {
    // A page's query that waits rather than draw stale, built from one that is never fresh, or
    // that nobody may keep: the
    // build's own read of it makes the page's key old while that build runs.
    const opened = (settle: Duration.Input, hangs?: number) => {
      const counts = { log: 0, opened: 0 }
      // The store ends a load's attempt once its answer is written: held open there, the
      // load still runs with its answer already in the cache.
      const hold = { landed: false }
      const lingering = Effect.flatMap(LoadAttempt, (attempt) =>
        Option.match(
          Option.filter(Option.fromUndefinedOr(attempt), () => hold.landed),
          {
            onNone: () => Effect.void,
            onSome: ({ scope }) => Scope.addFinalizer(scope, Effect.sleep("200 millis")),
          },
        ),
      )
      const Log = Query.define("test/deps/Log", {
        args: { id: Schema.String },
        staleTime: 0,
        success: Schema.String,
        fetch: ({ id }, { respond }) =>
          Effect.map(Effect.sleep("50 millis"), () => {
            if (log === "no-store") respond(new Headers({ "cache-control": log }))
            return `${id} #${++counts.log}`
          }),
      })
      const Opened = Query.define("test/deps/Opened", {
        args: { id: Schema.String },
        staleTime: "5 seconds",
        whenStale: "wait",
        success: Schema.String,
        fetch: (args) =>
          Effect.suspend(
            () => (
              counts.opened++,
              Effect.tap(Log.get(args), () =>
                Effect.andThen(Effect.sleep(settle), counts.opened === hangs ? Effect.never : lingering),
              )
            ),
          ).pipe(Effect.orDie),
      })
      const page = Route.define({
        id: "t",
        params: Schema.Struct({ id: Schema.String }),
        search: Schema.Struct({ step: Schema.optional(Schema.String) }),
        query: ({ params }) => Route.query(Opened, { id: params.id }),
      })
      const slow = Route.define({ id: "slow", load: () => Effect.as(Effect.sleep("5 seconds"), "slow") })
      const start = Effect.gen(function* () {
        const memory = yield* Navigation.makeMemory("https://app.test/t/a")
        const router = yield* Router.make({
          routes: Route.tree([
            { path: "/t/:id", route: page },
            { path: "/slow", route: slow },
          ]),
        }).pipe(Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)))
        yield* router.firstScreen
        return router
      })
      type Started = Effect.Success<typeof start>
      const run = <A>(body: (router: Started) => Effect.Effect<A, unknown, Provided>) =>
        ticking(api(), Effect.flatMap(start, body))
      const shown = (router: Started) => {
        const screen = router.snapshot().screen
        return { href: screen.href, data: screen._tag === "Ready" ? screen.data : undefined }
      }
      return { counts, hold, Log, run, shown }
    }

    it.effect("a page read again after a visit stops once its build's own read lands", () =>
      Effect.gen(function* () {
        const t = opened("0 millis")
        yield* t.run((router) =>
          Effect.gen(function* () {
            yield* router.navigate("/t/a?step=1")
            const loaded = { ...t.counts }
            yield* Effect.sleep("2 seconds")
            expect(t.counts).toEqual(loaded)
            expect(t.shown(router)).toEqual({ href: "/t/a?step=1", data: `a #${t.counts.log}` })
          }),
        )
      }),
    )

    it.effect("a part changed after the page's build read it still builds the page again", () =>
      Effect.gen(function* () {
        const t = opened("200 millis")
        yield* t.run((router) =>
          Effect.gen(function* () {
            const visit = yield* Effect.forkChild(router.navigate("/t/a?step=1"))
            // Its build has read the log and is still running when the log changes.
            yield* Effect.sleep("100 millis")
            expect(yield* t.Log.get({ id: "a" })).toBe("a #3")
            yield* Fiber.join(visit)
            yield* Effect.sleep("2 seconds")
            expect(t.shown(router)).toEqual({ href: "/t/a?step=1", data: "a #4" })
            expect(t.counts).toEqual({ log: 4, opened: 3 })
            // And once it has landed, with no build left running.
            expect(yield* t.Log.get({ id: "a" })).toBe("a #5")
            yield* Effect.sleep("2 seconds")
            expect(t.shown(router)).toEqual({ href: "/t/a?step=1", data: "a #6" })
            expect(t.counts).toEqual({ log: 6, opened: 4 })
          }),
        )
      }),
    )

    it.effect("a part changed after the page's build landed, while its load ends, builds the page again", () =>
      Effect.gen(function* () {
        const t = opened("0 millis")
        yield* t.run((router) =>
          Effect.gen(function* () {
            t.hold.landed = true
            const visit = yield* Effect.forkChild(router.navigate("/t/a?step=1"))
            // The build has landed "a #2", and its load is still ending, when the log changes.
            yield* Effect.sleep("100 millis")
            t.hold.landed = false
            expect(yield* t.Log.get({ id: "a" })).toBe("a #3")
            yield* Fiber.join(visit)
            yield* Effect.sleep("3 seconds")
            expect(t.shown(router)).toEqual({ href: "/t/a?step=1", data: "a #4" })
            expect(t.counts).toEqual({ log: 4, opened: 3 })
          }),
        )
      }),
    )

    it.effect("a build that only ever read a part already changed is not the screen's answer", () =>
      Effect.gen(function* () {
        const t = opened("200 millis")
        yield* t.run((router) =>
          Effect.gen(function* () {
            // The refresh of the page shown is the build's only reader that draws.
            yield* Effect.forkChild(router.navigate("/t/a?step=1"))
            yield* Effect.sleep("100 millis")
            yield* Effect.forkChild(router.navigate("/slow"))
            // The log changes during each of the build's four attempts: the last one's
            // answer is given to its readers, and kept by no one.
            yield* Effect.repeat(Effect.andThen(t.Log.get({ id: "a" }), Effect.sleep("200 millis")), Schedule.recurs(3))
            yield* Effect.sleep("500 millis")
            expect(t.shown(router)).toEqual({ href: "/t/a", data: "a #10" })
            expect(t.counts).toEqual({ log: 10, opened: 6 })
          }),
        )
      }),
    )

    it.effect("a build that hangs after its own read is retried by the next visit, as any other", () =>
      Effect.gen(function* () {
        const t = opened("0 millis", 2)
        yield* t.run((router) =>
          Effect.gen(function* () {
            // The build reads the log, which makes the page's key old, and then never answers:
            // the refresh waits for it beside the visit.
            yield* Effect.forkChild(router.navigate("/t/a?step=1"))
            yield* Effect.sleep("12 seconds")
            yield* Effect.forkChild(router.navigate("/t/a?step=2"))
            yield* Effect.sleep("1 second")
            expect(t.shown(router)).toEqual({ href: "/t/a?step=2", data: "a #3" })
            expect(t.counts).toEqual({ log: 3, opened: 3 })
          }),
        )
      }),
    )

    it.effect("the build reaches the screen when the visit that started it is superseded", () =>
      Effect.gen(function* () {
        const t = opened("200 millis")
        yield* t.run((router) =>
          Effect.gen(function* () {
            yield* Effect.forkChild(router.navigate("/t/a?step=1"))
            yield* Effect.sleep("100 millis")
            yield* Effect.forkChild(router.navigate("/slow"))
            yield* Effect.sleep("300 millis")
            expect(t.shown(router)).toEqual({ href: "/t/a", data: "a #2" })
            expect(t.counts).toEqual({ log: 2, opened: 2 })
          }),
        )
      }),
    )
  })
})
