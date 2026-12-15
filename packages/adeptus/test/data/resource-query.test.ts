// A resource that is a query's entry: shared by every route that reads it, whatever
// each calls it, made old by the query, kept as the entry.
import { Effect, Layer, Schema } from "effect"
import { TestClock } from "effect/testing"
import { describe, expect, it } from "vitest"
import { Query, Route, Router } from "../../src"
import { Store } from "../../src/advanced"
import * as Navigation from "../../src/navigation"
import type { AnyRoute, RouterService } from "../../src"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

function app() {
  const fetches: Array<string> = []
  const notes = new Map([["atlas", ["first"]]])
  class NotesOf extends Query.Service<NotesOf>()("test/resource/NotesOf", {
    args: { artwork: Schema.String },
    success: Schema.Array(Schema.String),
    staleTime: "1 minute",
  }) {
    static readonly layer = this.toLayer(({ artwork }) =>
      Effect.as(Effect.sleep("20 millis"), notes.get(artwork) ?? []).pipe(
        Effect.tap(() => Effect.sync(() => fetches.push(artwork))),
      ),
    )
  }
  // Two pages that read the same notes, each under a name of its own.
  const detail = Route.define({
    id: "detail",
    load: () => Effect.succeed({ artwork: "atlas" }),
    resources: ({ data }) => ({ notes: Route.query(NotesOf, { artwork: data.artwork }) }),
  })
  const summary = Route.define({
    id: "summary",
    load: () => Effect.succeed({ artwork: "atlas" }),
    resources: ({ data }) => ({ annotations: Route.query(NotesOf, { artwork: data.artwork }) }),
  })
  return {
    fetches,
    notes,
    NotesOf,
    routes: Route.tree([
      { path: "/detail", route: detail },
      { path: "/summary", route: summary },
    ]),
    detail,
    summary,
  }
}

const resourcesOf = (router: RouterService<AnyRoute>) => {
  const screen = router.snapshot().screen
  return screen._tag === "Ready" ? screen.resources : null
}

const run = <A>(
  a: ReturnType<typeof app>,
  body: (router: RouterService<AnyRoute>) => Effect.Effect<A, unknown, Store.Store | Store.Ports>,
) =>
  Effect.runPromise(
    Effect.gen(function* () {
      // The test's clock, a millisecond a turn: every sleep ends in the order it says.
      yield* Effect.forkScoped(Effect.forever(Effect.andThen(TestClock.adjust("1 millis"), Effect.yieldNow)))
      const memory = yield* Navigation.makeMemory("https://app.test/detail")
      const router = yield* Router.make({ routes: a.routes }).pipe(
        Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)),
        Effect.provide(yield* Layer.build(a.NotesOf.layer)),
      )
      yield* Effect.sleep("40 millis")
      return yield* body(router)
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerMemory, headless)), Effect.provide(TestClock.layer())),
  )

describe("a resource read from a query", () => {
  it("two routes that name it apart share one entry and one fetch", () => {
    const a = app()
    return run(a, (router) =>
      Effect.gen(function* () {
        expect(resourcesOf(router)).toEqual({ notes: { _tag: "Ready", value: ["first"] } })
        yield* router.navigate("/summary")
        // Drawn Ready at once, from the entry the detail read.
        expect(resourcesOf(router)).toEqual({ annotations: { _tag: "Ready", value: ["first"] } })
        expect(a.fetches).toEqual(["atlas"])
      }),
    )
  })

  it("made old by its query from anywhere, it is loaded again and reaches the screen in place", () => {
    const a = app()
    return run(a, (router) =>
      Effect.gen(function* () {
        const before = router.snapshot().screen.screenId
        a.notes.set("atlas", ["first", "second"])
        yield* a.NotesOf.invalidate({ artwork: "atlas" })
        yield* Effect.sleep("40 millis")
        expect(resourcesOf(router)).toEqual({ notes: { _tag: "Ready", value: ["first", "second"] } })
        expect(router.snapshot().screen.screenId).toBe(before)
      }),
    )
  })
})
