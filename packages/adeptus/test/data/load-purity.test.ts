// Address preparation only evaluates query declarations. Effect loaders run at read time.
import { Effect, Layer, Schema } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Query, Route, Router } from "../../src"
import * as Navigation from "../../src/navigation"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

describe("a route's load", () => {
  it.effect("invokes the Effect loader once and runs its work once", () =>
    Effect.gen(function* () {
      const counts = { called: 0, ran: 0 }
      const page = Route.define({
        id: "p",
        load: () => {
          counts.called++
          return Effect.sync(() => (counts.ran++, "p"))
        },
      })
      yield* Effect.gen(function* () {
        const memory = yield* Navigation.makeMemory("https://app.test/p")
        const router = yield* Router.make({ routes: Route.tree([{ path: "/p", route: page }]) }).pipe(
          Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)),
        )
        yield* router.firstScreen
      }).pipe(Effect.provide(Layer.merge(layerMemory, headless)), Effect.scoped)
      expect(counts.ran).toBe(1)
      expect(counts.called).toBe(1)
    }),
  )

  it.effect("returning a query's entry: the router reads the entry, and the function runs nothing", () =>
    Effect.gen(function* () {
      let fetches = 0
      class Item extends Query.Service<Item>()("test/purity/Item", {
        args: { id: Schema.String },
        success: Schema.String,
      }) {
        static readonly layer = this.toLayer(({ id }) => Effect.sync(() => (fetches++, `item ${id}`)))
      }
      const page = Route.define({
        id: "i",
        params: Schema.Struct({ id: Schema.String }),
        query: ({ params }) => Route.query(Item, { id: params.id }),
      })
      const shown = yield* Effect.provide(
        Effect.gen(function* () {
          const memory = yield* Navigation.makeMemory("https://app.test/i/1")
          const router = yield* Router.make({ routes: Route.tree([{ path: "/i/:id", route: page }]) }).pipe(
            Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)),
          )
          yield* router.firstScreen
          const screen = router.snapshot().screen
          return {
            key: screen._tag === "Ready" ? screen.key : null,
            data: screen._tag === "Ready" ? screen.data : null,
          }
        }).pipe(Effect.provide(Layer.mergeAll(layerMemory, Item.layer)), Effect.scoped),
        headless,
      )
      expect(shown).toEqual({ key: 'query:test/purity/Item:{"id":"1"}', data: "item 1" })
      expect(fetches).toBe(1)
    }),
  )
})
