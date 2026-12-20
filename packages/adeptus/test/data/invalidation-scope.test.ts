// What an explicit invalidation loads again: of what is on screen, what it made old
// (by key, by tag, or built from them), each key once; nothing else. What it made old
// off screen loads again when it is seen.
import { Effect, Layer, Schema } from "effect"
import type { Scope } from "effect"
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
const onPlatform = <A>(body: Effect.Effect<A, unknown, Scope.Scope | Layer.Success<typeof platform>>) =>
  body.pipe(Effect.provide(platform))
// Lets the loads behind the screen land on the real clock, so every test here runs
// with `it.live`.
const settle = Effect.sleep("30 millis")

const otherTag = Query.tag("o")

const fixture = (
  name: string,
  names: (
    detail: Query.Defined<string, { readonly id: number }, string, never, never>,
  ) => ReadonlyArray<import("../../src/core/query/RouteQuery").Invalidated>,
  ids: readonly [number, number],
) => {
  const server = { version: 0, page: 0, other: 0 }
  const fetched: Array<number> = []
  const detail = Query.define(name, {
    args: { id: Schema.Number },
    success: Schema.String,
    fetch: ({ id }) =>
      Effect.sync(() => {
        fetched.push(id)
        return `${id}@${server.version}`
      }),
  })
  const page = Route.define({
    id: "p",
    load: { key: () => "p", run: () => Effect.sync(() => ++server.page) },
    // Two parts of one screen that read the same query, neither inside the other.
    resources: () => ({ a: Route.query(detail, { id: ids[0] }), b: Route.query(detail, { id: ids[1] }) }),
    actions: ({ action }) => ({
      save: action({ run: () => Effect.sync(() => void server.version++), invalidates: () => names(detail) }),
    }),
  })
  const other = Route.define({
    id: "o",
    load: {
      key: () => "o",
      tags: () => [otherTag],
      run: () => Effect.sync(() => `other@${server.version}#${++server.other}`),
    },
  })
  return {
    server,
    fetched,
    detail,
    page,
    other,
    routes: Route.tree([
      { path: "/", route: page },
      { path: "/other", route: other },
    ]),
  }
}

it.live("two parts that read the same key: one load, both drawn again", () =>
  onPlatform(
    Effect.gen(function* () {
      const { server, fetched, page, routes } = fixture(
        "scope/same",
        (detail) => [Route.query(detail, { id: 1 })],
        [1, 1],
      )
      const router = yield* Router.make({ routes })
      yield* router.firstScreen
      yield* settle
      fetched.length = 0
      yield* router.act(page, "save", "/")
      yield* settle
      expect(fetched).toEqual([1])
      expect(server.page).toBe(1)
      expect(router.snapshot().screen).toMatchObject({
        resources: { a: { _tag: "Ready", value: "1@1" }, b: { _tag: "Ready", value: "1@1" } },
      })
    }),
  ),
)

it.live("two parts of different keys named by the query's tag: each loads once", () =>
  onPlatform(
    Effect.gen(function* () {
      const { server, fetched, page, routes } = fixture("scope/tag", (detail) => [detail], [1, 2])
      const router = yield* Router.make({ routes })
      yield* router.firstScreen
      yield* settle
      fetched.length = 0
      yield* router.act(page, "save", "/")
      yield* settle
      expect(fetched.toSorted()).toEqual([1, 2])
      expect(server.page).toBe(1)
      expect(router.snapshot().screen).toMatchObject({
        resources: { a: { _tag: "Ready", value: "1@1" }, b: { _tag: "Ready", value: "2@1" } },
      })
    }),
  ),
)

it.live("what it names off screen is only made old: it loads when it is seen", () =>
  onPlatform(
    Effect.gen(function* () {
      const { server, page, routes } = fixture("scope/away", () => [otherTag], [1, 2])
      const router = yield* Router.make({ routes })
      yield* router.navigate("/other")
      yield* router.navigate("/")
      yield* settle
      const before = server.other
      const pageLoads = server.page
      yield* router.act(page, "save", "/")
      yield* settle
      expect([server.other, server.page]).toEqual([before, pageLoads])
      yield* router.navigate("/other")
      expect(router.snapshot().screen).toMatchObject({ _tag: "Ready", data: `other@1#${before + 1}` })
    }),
  ),
)

it.live("a query's invalidate, from a view, loads again its part alone", () =>
  onPlatform(
    Effect.gen(function* () {
      const { server, fetched, detail, routes } = fixture("scope/view", () => [], [1, 2])
      const router = yield* Router.make({ routes })
      yield* router.firstScreen
      yield* settle
      fetched.length = 0
      server.version++
      yield* detail.invalidate({ id: 2 })
      yield* settle
      expect([fetched, server.page]).toEqual([[2], 1])
      expect(router.snapshot().screen).toMatchObject({
        resources: { a: { _tag: "Ready", value: "1@0" }, b: { _tag: "Ready", value: "2@1" } },
      })
    }),
  ),
)
