// A query built from others (its fetcher gets them), and a load that reads queries:
// the store knows what each was built from, so a change to a part reaches them.
import { Effect, Layer, Schema } from "effect"
import type { Scope } from "effect"
import { TestClock } from "effect/testing"
import { describe, expect, it } from "@effect/vitest"
import { Query, Route, Router, Session } from "../../src"
import { Store } from "../../src/advanced"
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
})
