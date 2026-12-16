import { Cause, Deferred, Effect, Layer, Queue, Schema, Stream } from "effect"
import { expect, it } from "@effect/vitest"
import { Query, Route, Router } from "../../src"
import { Store } from "../../src/advanced"
import * as Navigation from "../../src/navigation"
import type { LateEntry } from "../../src/internal"
import { headless } from "../support/headless"

// No memory cache and synchronous decoders/fetchers expose the interval between
// the first reader finishing and its sibling starting the same read.
const cases = [
  { result: { _tag: "Success", value: "server" }, expected: "server", fetches: 0 },
  { result: { _tag: "Defect" }, expected: "client", fetches: 1 },
  { result: { _tag: "Success", value: 0 }, expected: "client", fetches: 1 },
  { result: { _tag: "Omitted", reason: "no-store" }, expected: "client", fetches: 1 },
] as const

it.live.each(cases.flatMap((test) => [true, false].map((buffered) => ({ ...test, buffered }))))(
  "shares a synchronous $result._tag with both readers (buffered=$buffered, fetches=$fetches)",
  ({ result, expected, fetches, buffered }) =>
    Effect.gen(function* () {
      const queue = yield* Queue.unbounded<LateEntry, Cause.Done>()
      const drained = yield* Deferred.make<void>()
      const late = Stream.fromQueue(queue).pipe(Stream.ensuring(Deferred.succeed(drained, undefined)))
      let calls = 0
      const cover = Query.define("siblings/cover", {
        success: Schema.String,
        freshness: "http",
        fetch: (_, context) =>
          Effect.sync(() => {
            calls++
            context.respond(new Headers({ "cache-control": "no-store" }))
            return "client"
          }),
      })
      const title = Query.define("siblings/title", {
        success: Schema.String,
        fetch: () => Effect.as(Effect.when(Deferred.await(drained), Effect.succeed(buffered)), "book"),
      })
      const page = Route.define({
        id: "books",
        query: () => Route.query(title, {}),
        resources: () => ({ large: Route.query(cover, {}), thumb: Route.query(cover, {}) }),
      })
      const pending = { key: yield* cover.keyOfEffect({}), query: cover.definition.name }
      const render = "books"
      const identity = ""
      const entry = { ...pending, result, lifetime: { freshFor: 60_000, usableFor: null } }
      const send = Effect.andThen(Queue.offer(queue, { render, identity, entry }), Queue.end(queue))
      yield* Effect.when(send, Effect.succeed(buffered))
      const router = yield* Router.make({
        routes: Route.tree([{ path: "/", route: page }]),
        hydrate: { identity, render, pending: [pending], late, entries: [] },
      })
      yield* router.firstScreen
      yield* Effect.when(send, Effect.succeed(!buffered))
      const ready = { _tag: "Ready", value: expected }
      yield* Effect.promise(() =>
        expect
          .poll(() => router.snapshot().screen)
          .toMatchObject({
            routeId: "books",
            resources: { large: ready, thumb: ready },
          }),
      )
      expect(calls).toBe(fetches)
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.mergeAll(headless, Store.none, Navigation.layerMemory("https://app.test/"))),
    ),
)
