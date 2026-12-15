import { Boolean as Bool, Deferred, Effect, Fiber, Layer, Option, Result, Schema, SchemaGetter, Stream } from "effect"
import { expect, expectTypeOf, it } from "vitest"
import { Query, Route, Router, type CacheKey, type LoadContext, type QueryContext } from "../../src"
import * as Navigation from "../../src/navigation"
import { dataKeyOfMatch } from "../../src/core/cache/CacheKey"
import { isDecoded, match, rootsOf } from "../../src/core/route/Route"
import { dataKeyOf } from "../../src/core/router/reads/Addresses"
import { queryAt } from "../../src/core/router/reads/Queries"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"
import { node, objectOutlet, objectViews } from "../support/objectHost"

const url = new URL("https://app.test/")

// Even a single binding returned verbatim by a route may be used in independent trees.
const sharedBinding = (encode: (text: string) => Effect.Effect<string>) => {
  const term = Schema.NonEmptyString.pipe(
    Schema.decodeTo(Schema.String, {
      decode: SchemaGetter.transform((text) => text),
      encode: SchemaGetter.transformEffect(encode),
    }),
  )
  const source = Query.define("matches/search", {
    args: { term },
    success: Schema.String,
    fetch: ({ term }) => Effect.succeed(term),
  })
  const binding = Route.query(source, { term: "ada" })
  const route = Route.define({ id: "search", query: () => binding })
  const resolve = () =>
    Effect.map(match(rootsOf(Route.tree([{ path: "/", route }])), url), (matched) =>
      Option.getOrThrow(Option.filter(matched, isDecoded)),
    )
  return { binding, resolve }
}

it("retries a shared query's failed argument encoder on the next match", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const first = yield* Deferred.make<void>()
      const { binding, resolve } = sharedBinding((text) =>
        Effect.map(Deferred.succeed(first, undefined), (initial) =>
          Bool.match(initial, {
            onTrue: () => "",
            onFalse: () => text,
          }),
        ),
      )
      const failed = yield* resolve()
      expect(Result.isFailure(failed.prepared)).toBe(true)
      const retry = yield* resolve()
      expect(Result.isSuccess(retry.prepared)).toBe(true)
      expect(Option.getOrThrow(queryAt(retry))).toBe(binding)
      expect(Option.isNone(queryAt(failed))).toBe(true)
    }),
  ))

it("keeps the winning match's query and key when another tree's encoding fails later", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const entered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const { binding, resolve } = sharedBinding((text) =>
        Effect.flatMap(Deferred.succeed(entered, undefined), (initial) =>
          Bool.match(initial, {
            onTrue: () => Effect.as(Deferred.await(release), ""),
            onFalse: () => Effect.succeed(text),
          }),
        ),
      )
      const pending = yield* Effect.forkChild(resolve())
      yield* Deferred.await(entered)
      const ready = yield* resolve()
      const key = dataKeyOf(ready, url)
      expect(key).toBe('query:matches/search:{"term":"ada"}')
      expect(Option.getOrThrow(queryAt(ready))).toBe(binding)
      yield* Deferred.succeed(release, undefined)
      const failed = yield* Fiber.join(pending)
      expect(Result.isFailure(failed.prepared)).toBe(true)
      expect(Result.isSuccess(ready.prepared)).toBe(true)
      expect(dataKeyOf(ready, url)).toBe(key)
      expect(Option.getOrThrow(queryAt(ready))).toBe(binding)
    }),
  ))

it("never invokes an Effect loader to discover a query or a cache key", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const signals: Array<AbortSignal> = []
      const route = Route.define({
        id: "ordinary",
        load: (context) => {
          expectTypeOf(context).toEqualTypeOf<LoadContext<{}, {}>>()
          expect(context.cache).toBe("default")
          expect(context.formData).toBeNull()
          expect(typeof context.respond).toBe("function")
          signals.push(context.signal)
          return Effect.succeed("loaded")
        },
      })
      const mounted = rootsOf(Route.tree([{ path: "/", route }]))
      const found = Option.getOrThrow(Option.filter(yield* match(mounted, url), isDecoded))
      expect(Option.isNone(queryAt(found))).toBe(true)
      expect(dataKeyOf(found, url)).toBe((yield* route.cacheKeyEffect({ params: {}, url })).name)
      expect(signals).toHaveLength(0)
      const signal = new AbortController().signal
      expect(yield* route.load({ params: {}, search: {}, url, signal })).toBe("loaded")
      expect(signals).toHaveLength(1)
      expect(signals[0]).toBe(signal)
    }),
  ))

it("exposes only the address to a query and the real HTTP context to its fetcher", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const source = Query.define("matches/context", {
        args: { term: Schema.String },
        success: Schema.String,
        fetch: ({ term }, { cache }) => Effect.succeed(term + "/" + cache),
      })
      const route = Route.define({
        id: "lookup",
        search: Schema.Struct({ term: Schema.String }),
        query: (address) => {
          expectTypeOf(address).toEqualTypeOf<QueryContext<{}, { readonly term: string }>>()
          expect(Object.keys(address).sort()).toEqual(["params", "search", "url"])
          return Route.query(source, { term: address.search.term })
        },
      })
      const signal = new AbortController().signal
      const input = { signal, url, params: {}, search: { term: "ada" } }
      expect(yield* route.load({ ...input, cache: "no-cache" })).toBe("ada/no-cache")
      expect(yield* route.load(input)).toBe("ada/default")
    }),
  ))

it("draws and updates a page with the query contract resolved once for that match", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      let declarations = 0
      let encodings = 0
      const term = Schema.String.pipe(
        Schema.decodeTo(Schema.String, {
          decode: SchemaGetter.transform((text) => text),
          encode: SchemaGetter.transformEffect((text) =>
            Effect.promise(async () => {
              encodings++
              return text
            }),
          ),
        }),
      )
      const source = Query.define("matches/view", {
        args: { term },
        success: Schema.String,
        staleTime: "1 hour",
        fetch: ({ term }) => Effect.succeed(term),
      })
      const page = Route.define({
        id: "view",
        query: () => {
          declarations++
          return Route.query(source, { term: "ada" })
        },
      })
      const next = Route.define({ id: "next" })
      const routes = Route.tree([
        { path: "/", route: page },
        { path: "/next", route: next },
      ])
      const keys: Array<CacheKey<string>> = []
      const views = objectViews(routes, {
        view: {
          view: {
            ready: ({ data, dataKey }) => {
              keys.push(dataKey)
              return node("label", data)
            },
          },
        },
        next: { view: { ready: () => node("next") } },
      })
      const router = yield* Router.make({ routes })
      const draw = yield* objectOutlet(router, views)
      yield* router.firstScreen
      const initial = router.snapshot().screen
      if (initial._tag !== "Ready") throw new Error("Expected the query page")
      expect(draw()).toEqual(node("label", "ada"))
      yield* router.store.set(keys[0], "grace")
      yield* Stream.runHead(
        Stream.filter(router.changes, ({ screen }) => screen._tag === "Ready" && screen.data === "grace"),
      )
      expect(draw()).toEqual(node("label", "grace"))
      expect(keys.map((key) => key.name)).toEqual([initial.key, initial.key])
      expect({ declarations, encodings }).toEqual({ declarations: 1, encodings: 1 })
      yield* router.navigate("/next")
      expect(() => router[dataKeyOfMatch](initial)).toThrow(expect.objectContaining({ _tag: "RouteNotMounted" }))
    }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(headless, layerMemory, Navigation.layerMemory(url.href)))),
  ))

export function rejectMixedDataSources() {
  const lookup = Query.define("matches/lookup", { success: Schema.String, fetch: () => Effect.succeed("") })
  const query = () => Route.query(lookup, {})
  const load = (context: LoadContext<{}, {}>) => Effect.succeed(context.cache)
  // @ts-expect-error A query declaration cannot require the loader's HTTP capabilities.
  Route.define({ id: "capabilities", query: (_context: LoadContext<{}, {}>) => query() })
  // @ts-expect-error Effect loaders and query declarations are mutually exclusive.
  Route.define({ id: "mixed", load, query })
  // @ts-expect-error The router must not probe an Effect loader to discover a query.
  Route.define({ id: "probe", load: query })
  // @ts-expect-error A query declaration must describe an entry, not execute a read.
  Route.define({ id: "read", query: () => Effect.succeed("") })
}
