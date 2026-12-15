// An action names what it made old by the query itself: every entry of it, or the one
// entry of its arguments. Only those are loaded again.
import { Effect, Layer, Schema } from "effect"
import { expect, it } from "vitest"
import { Query, Route, Router } from "../../src"
import * as Navigation from "../../src/navigation"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

const app = Layer.merge(layerMemory, Navigation.layerMemory("https://example.test/"))

it("a query names every entry of it; a query with its arguments, that entry alone", () =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const fetched = { list: 0, detail: new Map<number, number>() }
        const list = Query.define("test/invalidates/list", {
          success: Schema.Number,
          staleTime: "1 hour",
          fetch: () => Effect.sync(() => ++fetched.list),
        })
        const detail = Query.define("test/invalidates/detail", {
          args: { id: Schema.Number },
          success: Schema.Number,
          staleTime: "1 hour",
          fetch: ({ id }) =>
            Effect.sync(() => {
              fetched.detail.set(id, (fetched.detail.get(id) ?? 0) + 1)
              return id
            }),
        })
        const page = Route.define({
          id: "page",
          query: () => Route.query(list, {}),
          resources: () => ({ one: Route.query(detail, { id: 1 }), two: Route.query(detail, { id: 2 }) }),
          actions: ({ action }) => ({
            // One entry: the detail of 1.
            renameOne: action({ run: () => Effect.void, invalidates: () => [Route.query(detail, { id: 1 })] }),
            // Every entry of the query.
            renameAll: action({ run: () => Effect.void, invalidates: () => [detail] }),
            // A query with no arguments, by itself.
            recount: action({ run: () => Effect.void, invalidates: () => [list] }),
          }),
        })
        const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: page }]) })
        yield* router.firstScreen
        const counts = () => ({ list: fetched.list, one: fetched.detail.get(1) ?? 0, two: fetched.detail.get(2) ?? 0 })
        const settled = (expected: ReturnType<typeof counts>) =>
          Effect.promise(() => expect.poll(counts).toEqual(expected))
        yield* settled({ list: 1, one: 1, two: 1 })
        yield* router.act(page, "renameOne", "/")
        yield* settled({ list: 1, one: 2, two: 1 })
        yield* router.act(page, "renameAll", "/")
        yield* settled({ list: 1, one: 3, two: 2 })
        yield* router.act(page, "recount", "/")
        yield* settled({ list: 2, one: 3, two: 2 })
        // Nothing else moved meanwhile.
        yield* Effect.sleep("30 millis")
        expect(counts()).toEqual({ list: 2, one: 3, two: 2 })
      }).pipe(Effect.scoped, Effect.provide(app)),
      headless,
    ),
  ))
