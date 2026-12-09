// A save that changes a page's data binds its resources to new arguments: they load
// once, for the new arguments, not again for the refresh that follows the save.
import { Effect, Layer, Schema } from "effect"
import type { Scope } from "effect"
import { expect, it } from "vitest"
import { Query, Route, Router, Session } from "../src"
import { Navigation, Store } from "../src/advanced"
import { testCache } from "./support/defaults"

const platform = Layer.mergeAll(Store.layer.pipe(Layer.provideMerge(testCache)), Session.anonymous, Navigation.layerMemory("https://app.test/"))
const run = <A>(body: Effect.Effect<A, unknown, Scope.Scope | Layer.Success<typeof platform>>) =>
  Effect.runPromise(body.pipe(Effect.scoped, Effect.provide(platform)))
// Lets the fibers that publish the refresh behind the screen run.
const settle = Effect.sleep("30 millis")

const fixture = (nextPage: number) => {
  const server = { page: 1, detail: 0 }
  const ids: Array<number> = []
  const detail = Query.define("reload-once/by-id", { args: { id: Schema.Number }, success: Schema.Number,
    fetch: ({ id }) => Effect.sync(() => {
      ids.push(id)
      return id * 100 + server.detail
    }) })
  const page = Route.define({ id: "p", key: () => "p", load: () => Effect.sync(() => server.page),
    resources: ({ data }) => ({ detail: Route.query(detail, { id: data }) }),
    actions: ({ action }) => ({ save: action({ run: () => Effect.sync(() => {
      server.page = nextPage
      server.detail = 1
    }), invalidates: () => ["p"] }) }) })
  return { server, ids, page }
}

it("a save loads the resource once, with its new arguments", () => run(Effect.gen(function*() {
  const { ids, page } = fixture(2)
  const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: page }]) })
  yield* router.firstScreen
  yield* settle
  yield* router.act(page, "save", "/")
  yield* settle
  expect(ids).toEqual([1, 2])
  expect(router.snapshot().screen).toMatchObject({ data: 2, resources: { detail: { _tag: "Ready", value: 201 } } })
})))

it("one whose arguments stay is loaded again by the refresh after a save, though nothing named it", () => run(Effect.gen(function*() {
  const { ids, page } = fixture(1)
  const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: page }]) })
  yield* router.firstScreen
  yield* settle
  yield* router.act(page, "save", "/")
  yield* settle
  expect(ids).toEqual([1, 1])
  expect(router.snapshot().screen).toMatchObject({ data: 1, resources: { detail: { _tag: "Ready", value: 101 } } })
})))
