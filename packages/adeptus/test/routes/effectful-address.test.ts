import { Context, Effect, Layer, Result, Schema, SchemaGetter, Option } from "effect"
import { expect, expectTypeOf, it } from "vitest"
import { AsyncQueryKey, HrefEncoderError, Query, Route, Router, type ServicesOf } from "../../src"
import * as Navigation from "../../src/navigation"
import { match, rootsOf, type Match } from "../../src/core/route/Route"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

const asyncText = Schema.String.pipe(
  Schema.decodeTo(Schema.String, {
    decode: SchemaGetter.transform((text) => text),
    encode: SchemaGetter.transformEffect((text) => Effect.promise(async () => text.toUpperCase())),
  }),
)

it("awaits path and search encoders and reports asynchronous work to synchronous callers", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const item = Route.define({
        id: "item",
        params: Schema.Struct({ id: asyncText }),
        search: Schema.Struct({ tag: asyncText }),
        load: () => Effect.succeed("data"),
      })
      const items = Route.tree([{ path: "/items/:id", route: item }])
      const result = items.hrefResult(item, { id: "one" }, { search: { tag: "a b" } })
      expect(Result.isFailure(result) && result.failure).toBeInstanceOf(HrefEncoderError)
      expect(Result.isFailure(result) && result.failure).toMatchObject({ asynchronous: true })
      expect(yield* items.link(item, { id: "one" }, { search: { tag: "a b" } })).toBe("/items/ONE?tag=A+B")
    }),
  ))

it("reads a single canonical store entry for the route and Query.get with an async argument encoder", () => {
  let loads = 0
  class ByName extends Query.Service<ByName>()("effectful-address/ByName", {
    args: { name: asyncText },
    success: Schema.String,
    staleTime: "1 hour",
  }) {}
  const route = Route.define({
    id: "by-name",
    params: Schema.Struct({ name: Schema.String }),
    query: ({ params }) => Route.query(ByName, { name: params.name }),
  })
  return Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const expected = yield* ByName.keyOfEffect({ name: "ada" })
        expect(ByName.keyOf({ name: "ada" })).toBeNull()
        const address = { params: { name: "ada" }, url: new URL("https://app.test/p/ada") }
        expect(() => route.cacheKey(address)).toThrow(AsyncQueryKey)
        expect((yield* route.cacheKeyEffect(address)).name).toBe(expected)
        const router = yield* Router.make({ routes: Route.tree([{ path: "/p/:name", route: route }]) })
        yield* router.firstScreen
        const screen = router.snapshot().screen
        expect(screen._tag === "Ready" && screen.key).toBe(expected)
        expect(yield* ByName.get({ name: "ADA" })).toBe("loaded 1")
        expect(loads).toBe(1)
      }).pipe(
        Effect.scoped,
        Effect.provide(
          Layer.mergeAll(
            Navigation.layerMemory("https://app.test/p/ada"),
            layerMemory,
            ByName.toLayer(() => Effect.sync(() => "loaded " + ++loads)),
          ),
        ),
      ),
      headless,
    ),
  )
})

class Needed extends Context.Service<Needed, string>()("effectful-address/Needed") {}
class Given extends Context.Service<Given, string>()("effectful-address/Given") {}

it("keeps possible Layer inputs and discharges only guaranteed outputs", () => {
  const give = Layer.effect(
    Given,
    Effect.map(Needed, (text) => text),
  )
  const withLayer = (provides: typeof give | typeof Layer.empty) =>
    Route.define({ id: "layers", provides, load: () => Effect.service(Given) })
  const reused = withLayer(give)
  const empty = withLayer(Layer.empty)
  const ordered = Route.define({ id: "ordered", provides: give, load: () => Effect.service(Given) })
  const early = Route.define({ id: "early", guard: () => Effect.asVoid(Given), provides: give })
  expectTypeOf<ServicesOf<typeof reused>>().toEqualTypeOf<Needed | Given>()
  expectTypeOf<ServicesOf<typeof empty>>().toEqualTypeOf<Needed | Given>()
  expectTypeOf<ServicesOf<typeof ordered>>().toEqualTypeOf<Needed>()
  expectTypeOf<ServicesOf<typeof early>>().toEqualTypeOf<Needed | Given>()
})

export function rejectQueryCodecServices() {
  const needsEncode = Schema.String.pipe(
    Schema.decodeTo(Schema.String, {
      decode: SchemaGetter.transform((text) => text),
      encode: SchemaGetter.transformEffect((text) => Effect.as(Needed, text)),
    }),
  )
  const needsDecode = Schema.String.pipe(
    Schema.decodeTo(Schema.String, {
      decode: SchemaGetter.transformEffect((text) => Effect.as(Needed, text)),
      encode: SchemaGetter.transform((text) => text),
    }),
  )
  Query.Service<never>()("effectful-address/Encode", {
    // @ts-expect-error An abbreviated field may not require an encoding service.
    args: { name: needsEncode },
    success: Schema.String,
  })
  Query.Service<never>()("effectful-address/Decode", {
    // @ts-expect-error An abbreviated field may not require a decoding service.
    args: { name: needsDecode },
    success: Schema.String,
  })
}

it("preserves all validation paths and messages for both an address and an action", () => {
  const address = Route.define({
    id: "address",
    params: Schema.Struct({ id: Schema.FiniteFromString, slug: Schema.String.check(Schema.isMinLength(3)) }),
    search: Schema.Struct({ rows: Schema.FiniteFromString, tag: Schema.String.check(Schema.isMinLength(3)) }),
    load: () => Effect.void,
    actions: ({ action }) => ({
      save: action({
        input: Schema.Struct({
          since: Schema.FiniteFromString,
          meta: Schema.fromJsonString(
            Schema.Struct({ names: Schema.Array(Schema.String.check(Schema.isMinLength(3))) }),
          ),
        }),
        run: () => Effect.void,
      }),
    }),
  })
  return Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        // Adapted: a match says whether it decoded by its `_tag`; an Invalid one holds why not.
        const tree = Route.tree([{ path: "/p/:id/:slug", route: address }])
        const whyNot = (found: Option.Option<Match>) =>
          Option.getOrNull(
            Option.map(
              Option.filter(found, (found) => found._tag === "Invalid"),
              (found) => found.error,
            ),
          )
        const params = whyNot(yield* match(rootsOf(tree), new URL("https://app.test/p/no/a?rows=0&tag=tag")))
        expect(params?.issues).toEqual([
          { path: ["id"], message: expect.stringMatching(/./) },
          { path: ["slug"], message: expect.stringMatching(/./) },
        ])
        const search = whyNot(yield* match(rootsOf(tree), new URL("https://app.test/p/2/slug?rows=no&tag=x")))
        expect(search?.fields).toEqual(["rows", "tag"])
        expect(search?.issues?.map((issue) => issue.path)).toEqual([["rows"], ["tag"]])
        const router = yield* Router.make({ routes: tree })
        yield* router.firstScreen
        const posted = yield* Effect.result(
          router.act(address, "save", "/p/1/slug?rows=1&tag=tag", {
            since: "no",
            meta: JSON.stringify({ names: ["x"] }),
          }),
        )
        expect(Result.isFailure(posted) && posted.failure).toMatchObject({
          _tag: "InvalidActionInput",
          issues: [
            { path: ["since"], message: expect.stringMatching(/./) },
            { path: ["meta", "names", 0], message: expect.stringMatching(/./) },
          ],
        })
      }).pipe(
        Effect.scoped,
        Effect.provide(Layer.merge(Navigation.layerMemory("https://app.test/p/1/slug?rows=1&tag=tag"), layerMemory)),
      ),
      headless,
    ),
  )
})

it("uses each caller's explicit search for the query key and data", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const byTerm = Query.define("effectful-address/ByTerm", {
        args: { term: Schema.String },
        success: Schema.String,
        fetch: ({ term }) => Effect.succeed(term),
      })
      const route = Route.define({
        id: "results",
        search: Schema.Struct({ term: Schema.String }),
        query: ({ search }) => Route.query(byTerm, { term: search.term }),
      })
      const params = {}
      const url = new URL("https://app.test/results")
      const signal = new AbortController().signal
      for (const term of ["first", "second", "first"]) {
        const address = { params, url, search: { term } }
        const expected = yield* byTerm.keyOfEffect({ term })
        expect(route.cacheKey(address).name).toBe(expected)
        expect(Result.getOrThrow(route.cacheKeyResult(address)).name).toBe(expected)
        expect((yield* route.cacheKeyEffect(address)).name).toBe(expected)
        expect(yield* route.load({ ...address, signal })).toBe(term)
      }
    }),
  ))
