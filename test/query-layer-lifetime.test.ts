// A query's Layer and the loads its fetcher runs: which services a fetch sees.
import { Context, Effect, Layer, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { Query } from "../src/router"
import { Store } from "../src/router/advanced"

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
        Effect.provide(Store.layerMemory),
      ),
    )
    expect(seen).toBe("atlas@branch")
  })

  it("what its fetcher acquired as it was built stays the one it was built with", async () => {
    class Price extends Query.Service<Price>()("test/query-layer/Built", {
      args: { item: Schema.String },
      success: Schema.String,
    }) {
      static readonly layer = this.toLayer(Effect.map(Region, (region) => ({ item }: { readonly item: string }) =>
        Effect.succeed(`${item}@${region}`)))
    }
    const seen = await Effect.runPromise(
      Price.get({ item: "atlas" }).pipe(
        Effect.provideService(Region, "branch"),
        Effect.provide(Price.layer.pipe(Layer.provide(Layer.succeed(Region, "app")))),
        Effect.provide(Store.layerMemory),
      ),
    )
    expect(seen).toBe("atlas@app")
  })
})
