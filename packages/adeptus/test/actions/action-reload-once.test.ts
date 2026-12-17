// A save that changes a page's data binds its resources to new arguments: they load
// once, for the new arguments, not again for the refresh that follows the save.
import { Effect, Layer, Option, Schema } from "effect"
import type { Scope } from "effect"
import { TestClock } from "effect/testing"
import { expect, it } from "@effect/vitest"
import { Query, Route, Router } from "../../src"
import { Store } from "../../src/advanced"
import * as Navigation from "../../src/navigation"
import { testCache } from "../support/defaults"
import { headless } from "../support/headless"

const platform = Layer.mergeAll(
  Store.layer.pipe(Layer.provideMerge(testCache)),
  headless,
  Navigation.layerMemory("https://app.test/"),
)
const run = <A>(body: Effect.Effect<A, unknown, Scope.Scope | Layer.Success<typeof platform>>) =>
  body.pipe(Effect.provide(platform))
// Drain the refresh fibers before checking both the screen and the exact load count.
const settle = TestClock.adjust("1 millis")

const pageTag = Query.tag("p")

const fixture = (nextPage: number, named: Option.Option<ReadonlyArray<Query.QueryTag>> = Option.some([pageTag])) => {
  const server = { page: 1, detail: 0 }
  const ids: Array<number> = []
  const detail = Query.define("reload-once/by-id", {
    args: { id: Schema.Number },
    success: Schema.Number,
    fetch: ({ id }) =>
      Effect.sync(() => {
        ids.push(id)
        return id * 100 + server.detail
      }),
  })
  const page = Route.define({
    id: "p",
    load: { key: () => "p", tags: () => [pageTag], run: () => Effect.sync(() => server.page) },
    resources: ({ data }) => ({ detail: Route.query(detail, { id: data }) }),
    actions: ({ action }) => {
      const run = () =>
        Effect.sync(() => {
          server.page = nextPage
          server.detail = 1
        })
      return {
        save: action(
          Option.match(named, {
            onNone: () => ({ run }),
            onSome: (names) => ({ run, invalidates: () => names }),
          }),
        ),
      }
    },
  })
  return { server, ids, page }
}

it.effect.each([true, false])("a save loads the resource once, with its new arguments (targeted %s)", (targeted) =>
  run(
    Effect.gen(function* () {
      const { ids, page } = fixture(2, targeted ? Option.some([pageTag]) : Option.none())
      const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: page }]) })
      yield* router.firstScreen
      yield* settle
      yield* router.act(page, "save", "/")
      yield* settle
      expect(ids).toEqual([1, 2])
      expect(router.snapshot().screen).toMatchObject({ data: 2, resources: { detail: { _tag: "Ready", value: 201 } } })
    }),
  ),
)

it.effect("one whose arguments stay is loaded again by the refresh of an action that names nothing", () =>
  run(
    Effect.gen(function* () {
      const { ids, page } = fixture(1, Option.none())
      const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: page }]) })
      yield* router.firstScreen
      yield* settle
      yield* router.act(page, "save", "/")
      yield* settle
      expect(ids).toEqual([1, 1])
      expect(router.snapshot().screen).toMatchObject({ data: 1, resources: { detail: { _tag: "Ready", value: 101 } } })
    }),
  ),
)

it.effect("one whose arguments stay is not loaded again when the action names only the page", () =>
  run(
    Effect.gen(function* () {
      const { ids, page } = fixture(1)
      const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: page }]) })
      yield* router.firstScreen
      yield* settle
      yield* router.act(page, "save", "/")
      yield* settle
      expect(ids).toEqual([1])
    }),
  ),
)
