// The eight cases of the Effect 4.2.0 review of 1404368: each one as the app sees it.
import { Effect, Layer, Schema } from "effect"
import { TestClock } from "effect/testing"
import { describe, expect, it } from "vitest"
import { Query } from "../src/router"
import { Store } from "../src/router/advanced"

const withClock = <A, R>(body: Effect.Effect<A, unknown, R>, layer: Layer.Layer<any>) =>
  Effect.runPromise(Effect.gen(function*() {
    yield* Effect.forkScoped(Effect.forever(Effect.andThen(TestClock.adjust("1 millis"), Effect.yieldNow)))
    return yield* body
  }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(Store.layerMemory, layer)), Effect.provide(TestClock.layer())) as Effect.Effect<A, unknown, never>)

describe("a query built from one that must be revalidated at once", () => {
  it("is not reused past it: the next read asks the origin again", async () => {
    const fetches: Array<string> = []
    class Child extends Query.Service<Child>()("test/astra/1/Child", { success: Schema.String }) {
      static readonly layer = this.toLayer((_, { respond }) =>
        Effect.sync(() => {
          fetches.push("child")
          respond(new Headers({ "cache-control": "max-age=0, must-revalidate" }))
          return `child #${fetches.length}`
        })
      )
    }
    class Parent extends Query.Service<Parent>()("test/astra/1/Parent", { success: Schema.String, staleTime: "1 minute" }) {
      static readonly layer = this.toLayer(() => Effect.map(Effect.orDie(Child.get({})), (child) => `parent of ${child}`))
    }
    await withClock(Effect.gen(function*() {
      expect(yield* Parent.get({})).toBe("parent of child #1")
      expect(yield* Parent.get({})).toBe("parent of child #2")
      expect(fetches).toEqual(["child", "child"])
    }), Layer.provideMerge(Parent.layer, Child.layer))
  })
})
