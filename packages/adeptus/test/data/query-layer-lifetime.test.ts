// A query's Layer and the loads its fetcher runs: which services a fetch sees, and
// that a fetch never outlives the Layer that made its fetcher.
import { Cause, Context, Deferred, Effect, Exit, Fiber, Layer, Scope, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { Query, QueryLayerClosed } from "../../src"
import { Store } from "../../src/advanced"
import { layerMemory } from "../support/defaults"

class Region extends Context.Service<Region, string>()("test/query-layer/Region") {}

describe("a query's Layer", () => {
  it("a fetch reads the services of the fiber that runs it before those its Layer was built with", async () => {
    class Price extends Query.Service<Price>()("test/query-layer/Price", {
      args: { item: Schema.String },
      success: Schema.String,
    }) {
      static readonly layer = this.toLayer(({ item }) => Effect.map(Region, (region) => `${item}@${region}`))
    }
    const seen = await Effect.runPromise(
      Price.get({ item: "atlas" }).pipe(
        // The branch says the region; the Layer was built in the app's.
        Effect.provideService(Region, "branch"),
        Effect.provide(Price.layer.pipe(Layer.provide(Layer.succeed(Region, "app")))),
        Effect.provide(layerMemory),
      ),
    )
    expect(seen).toBe("atlas@branch")
  })

  it("what its fetcher acquired as it was built stays the one it was built with", async () => {
    class Price extends Query.Service<Price>()("test/query-layer/Built", {
      args: { item: Schema.String },
      success: Schema.String,
    }) {
      static readonly layer = this.toLayer(
        Effect.map(
          Region,
          (region) =>
            ({ item }: { readonly item: string }) =>
              Effect.succeed(`${item}@${region}`),
        ),
      )
    }
    const seen = await Effect.runPromise(
      Price.get({ item: "atlas" }).pipe(
        Effect.provideService(Region, "branch"),
        Effect.provide(Price.layer.pipe(Layer.provide(Layer.succeed(Region, "app")))),
        Effect.provide(layerMemory),
      ),
    )
    expect(seen).toBe("atlas@app")
  })

  it("closed while its fetch runs, it interrupts and awaits the fetch before releasing what it acquired", async () => {
    const log: Array<string> = []
    const program = Effect.gen(function* () {
      const started = yield* Deferred.make<void>()
      const go = yield* Deferred.make<void>()
      class Notes extends Query.Service<Notes>()("test/query-layer/Notes", {
        args: { item: Schema.String },
        success: Schema.String,
      }) {
        static readonly layer = this.toLayer(
          Effect.gen(function* () {
            const open = yield* Effect.acquireRelease(
              Effect.sync(() => ({ open: true })),
              (resource) =>
                Effect.sync(() => {
                  resource.open = false
                  log.push("released")
                }),
            )
            return ({ item }: { readonly item: string }) =>
              Effect.gen(function* () {
                yield* Deferred.succeed(started, undefined)
                yield* Deferred.await(go)
                log.push(open.open ? `fetched ${item}` : `fetched ${item} with the resource closed`)
                return item
              }).pipe(Effect.onInterrupt(() => Effect.sync(() => log.push("fetch interrupted"))))
          }),
        )
      }
      // The Layer lives in a scope shorter than the store's.
      const scope = yield* Scope.make()
      const services = yield* Layer.buildWithScope(Notes.layer, scope)
      const reader = yield* Effect.forkChild(
        Effect.provideContext(
          Notes.get({ item: "atlas" }),
          Context.merge(yield* Effect.context<Store.Store>(), services),
        ),
      )
      yield* Deferred.await(started)
      // Its only reader leaves; the store's load goes on. Then the Layer closes.
      yield* Fiber.interrupt(reader)
      yield* Scope.close(scope, Exit.void)
      yield* Deferred.succeed(go, undefined)
      yield* Effect.yieldNow
      yield* Effect.sleep("5 millis")
    })
    await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(layerMemory)))
    expect(log).toEqual(["fetch interrupted", "released"])
  })

  it("still alive when one of two readers leaves, its fetch goes on for the other", async () => {
    const program = Effect.gen(function* () {
      const started = yield* Deferred.make<void>()
      const go = yield* Deferred.make<void>()
      class Notes extends Query.Service<Notes>()("test/query-layer/Shared", {
        args: { item: Schema.String },
        success: Schema.String,
      }) {
        static readonly layer = this.toLayer(({ item }) =>
          Effect.andThen(Deferred.succeed(started, undefined), Effect.as(Deferred.await(go), item)),
        )
      }
      return yield* Effect.gen(function* () {
        const first = yield* Effect.forkChild(Notes.get({ item: "atlas" }))
        yield* Deferred.await(started)
        const second = yield* Effect.forkChild(Notes.get({ item: "atlas" }))
        yield* Effect.yieldNow
        yield* Fiber.interrupt(first)
        yield* Deferred.succeed(go, undefined)
        return yield* Fiber.join(second)
      }).pipe(Effect.provide(Notes.layer))
    })
    expect(await Effect.runPromise(program.pipe(Effect.provide(layerMemory)))).toBe("atlas")
  })

  it("used once it has closed, its fetcher is not run: the read dies with QueryLayerClosed", async () => {
    let fetched = 0
    class Late extends Query.Service<Late>()("test/query-layer/Late", { success: Schema.String }) {
      static readonly layer = this.toLayer(() => Effect.sync(() => (fetched++, "late")))
    }
    // The Layer's scope ends with the Effect it is provided to; the fetcher is kept past it.
    const fetcher = await Effect.runPromise(
      Effect.provide(
        Effect.map(Late, (fetcher) => fetcher),
        Late.layer,
      ),
    )
    const exit = await Effect.runPromiseExit(
      Late.get({}).pipe(Effect.provideService(Late, fetcher), Effect.provide(layerMemory)),
    )
    expect(Exit.isFailure(exit) && Cause.squash(exit.cause)).toBeInstanceOf(QueryLayerClosed)
    expect(fetched).toBe(0)
  })
})
