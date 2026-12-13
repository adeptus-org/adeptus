// A route's `load` is called to learn what it reads before anything loads: whatever
// it returns, its work is the Effect's, run once per load; the function may be called
// more than once.
import { Effect, Layer, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { Query, Route, Router } from "../src"
import { Navigation } from "../src/advanced"
import { layerMemory } from "./support/defaults"
import { headless } from "./support/headless"

describe("a route's load", () => {
  it("returning an Effect: the Effect runs once per load, whatever the function was called for", async () => {
    const counts = { called: 0, ran: 0 }
    const page = Route.define({
      id: "p",
      load: () => {
        counts.called++
        return Effect.sync(() => (counts.ran++, "p"))
      },
    })
    await Effect.runPromise(Effect.gen(function*() {
      const memory = yield* Navigation.makeMemory("https://app.test/p")
      const router = yield* Router.make({ routes: Route.tree([{ path: "/p", route: page }]) }).pipe(Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)))
      yield* router.firstScreen
    }).pipe(Effect.provide(Layer.merge(layerMemory, headless)), Effect.scoped))
    expect(counts.ran).toBe(1)
    // Asked what it reads, and asked again to load: work in its body would run twice.
    expect(counts.called).toBeGreaterThan(1)
  })

  it("returning a query's entry: the router reads the entry, and the function runs nothing", async () => {
    let fetches = 0
    class Item extends Query.Service<Item>()("test/purity/Item", { args: { id: Schema.String }, success: Schema.String }) {
      static readonly layer = this.toLayer(({ id }) => Effect.sync(() => (fetches++, `item ${id}`)))
    }
    const page = Route.define({
      id: "i",
      params: Schema.Struct({ id: Schema.String }),
      load: ({ params }) => Route.query(Item, { id: params.id }),
    })
    const shown = await Effect.runPromise(Effect.provide(Effect.gen(function*() {
      const memory = yield* Navigation.makeMemory("https://app.test/i/1")
      const router = yield* Router.make({ routes: Route.tree([{ path: "/i/:id", route: page }]) }).pipe(Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)))
      yield* router.firstScreen
      const screen = router.snapshot().screen
      return { key: screen._tag === "Ready" ? screen.key : null, data: screen._tag === "Ready" ? screen.data : null }
    }).pipe(Effect.provide(Layer.mergeAll(layerMemory, Item.layer)), Effect.scoped), headless))
    expect(shown).toEqual({ key: 'query:test/purity/Item:{"id":"1"}', data: "item 1" })
    expect(fetches).toBe(1)
  })
})
