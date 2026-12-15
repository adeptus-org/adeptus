import { Effect, Exit, Result, Schema } from "effect"
import { expect, it } from "vitest"
import { InvalidRouteParams, InvalidSearch, Route, RouteNotMounted } from "../../src"
import type { RouteTree } from "../../src"

const Slug = Schema.String.check(Schema.isMinLength(1))
// A param whose encoded side has a check of its own: what the types cannot rule out.
const Trimmed = Schema.String.pipe(Schema.encodeTo(Schema.Trimmed))
const doc = Route.define({
  id: "doc",
  params: Schema.Struct({ slug: Trimmed }),
  search: Schema.Struct({ page: Schema.optional(Schema.FiniteFromString) }),
  load: () => Effect.succeed(1),
})
const plain = Route.define({ id: "item", params: Schema.Struct({ slug: Slug }), load: () => Effect.succeed(1) })
// The app's tree: what gives each route its address.
const links = Route.tree([
  { path: "/docs/:slug", route: doc },
  { path: "/items/:slug", route: plain },
])

it("builds an address as a Result and an Effect, its failure typed; href throws only that", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      expect(links.hrefResult(plain, { slug: "a b" })).toEqual(Result.succeed("/items/a%20b"))
      expect(yield* links.link(doc, { slug: "intro" }, { search: { page: 2 } })).toBe("/docs/intro?page=2")
      expect(links.href(doc, { slug: "intro" })).toBe("/docs/intro")

      // A segment that is no segment: typed, in E.
      const dot = yield* Effect.exit(links.link(plain, { slug: "." }))
      expect(Exit.isFailure(dot) && dot.cause.reasons[0]?._tag === "Fail" && dot.cause.reasons[0].error).toBeInstanceOf(
        InvalidRouteParams,
      )
      // An encoded side that refuses: typed too, naming the field.
      const spaced = links.hrefResult(doc, { slug: " intro " })
      expect(Result.isFailure(spaced) && spaced.failure).toMatchObject({ _tag: "InvalidRouteParams", fields: ["slug"] })
      const page = links.hrefResult(doc, { slug: "intro" }, { search: { page: Number.NaN } })
      expect(Result.isFailure(page) && page.failure).toBeInstanceOf(InvalidSearch)
      // href, which a view calls as it draws, throws that same error.
      expect(() => links.href(plain, { slug: "." })).toThrow(InvalidRouteParams)
    }),
  ))

// Text that makes no segment is a typed failure.
it("refuses an unpaired surrogate as InvalidRouteParams, in the Result and in the Effect", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const text = Route.define({
        id: "text",
        params: Schema.Struct({ value: Schema.String }),
        load: () => Effect.succeed(1),
      })
      const texts = Route.tree([{ path: "/texts/:value", route: text }])
      const lone = String.fromCharCode(0xd800)
      const result = texts.hrefResult(text, { value: lone })
      expect(Result.isFailure(result) && result.failure).toBeInstanceOf(InvalidRouteParams)
      const linked = texts.link(text, { value: lone })
      const exit = yield* Effect.exit(linked)
      expect(
        Exit.isFailure(exit) && exit.cause.reasons[0]?._tag === "Fail" && exit.cause.reasons[0].error,
      ).toBeInstanceOf(InvalidRouteParams)
    }),
  ))

it("says a route the tree does not mount in each of its three ways, naming it", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const elsewhere = Route.define({ id: "elsewhere", load: () => Effect.succeed(1) })
      // Read as any tree, as a view reads its app's: the route's type alone says its arguments.
      const asked: RouteTree = links
      expect(() => asked.href(elsewhere)).toThrow(RouteNotMounted)
      const result = asked.hrefResult(elsewhere)
      expect(Result.isFailure(result) && result.failure).toMatchObject({
        _tag: "RouteNotMounted",
        routeId: "elsewhere",
      })
      const exit = yield* Effect.exit(asked.link(elsewhere))
      expect(
        Exit.isFailure(exit) && exit.cause.reasons[0]?._tag === "Fail" && exit.cause.reasons[0].error,
      ).toMatchObject({ _tag: "RouteNotMounted", routeId: "elsewhere" })
    }),
  ))
