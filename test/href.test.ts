import { Effect, Exit, Result, Schema } from "effect"
import { expect, it } from "vitest"
import { InvalidRouteParams, InvalidSearch, Route } from "../src/router"

const Slug = Schema.String.check(Schema.isMinLength(1))
// A param whose encoded side has a check of its own: what the types cannot rule out.
const Trimmed = Schema.String.pipe(Schema.encodeTo(Schema.Trimmed))
const doc = Route.define("/docs/:slug", {
  id: "doc",
  params: Schema.Struct({ slug: Trimmed }),
  search: Schema.Struct({ page: Schema.optional(Schema.FiniteFromString) }),
  load: () => Effect.succeed(1),
})
const plain = Route.define("/items/:slug", { id: "item", params: Schema.Struct({ slug: Slug }), load: () => Effect.succeed(1) })

it("builds an address as a Result and an Effect, its failure typed; href throws only that", () =>
  Effect.runPromise(Effect.gen(function*() {
    expect(plain.hrefResult({ slug: "a b" })).toEqual(Result.succeed("/items/a%20b"))
    expect(yield* doc.link({ slug: "intro" }, { search: { page: 2 } })).toBe("/docs/intro?page=2")
    expect(doc.href({ slug: "intro" })).toBe("/docs/intro")

    // A segment that is no segment: typed, in E.
    const dot = yield* Effect.exit(plain.link({ slug: "." }))
    expect(Exit.isFailure(dot) && dot.cause.reasons[0]?._tag === "Fail" && dot.cause.reasons[0].error).toBeInstanceOf(InvalidRouteParams)
    // An encoded side that refuses: typed too, naming the field.
    const spaced = doc.hrefResult({ slug: " intro " })
    expect(Result.isFailure(spaced) && spaced.failure).toMatchObject({ _tag: "InvalidRouteParams", fields: ["slug"] })
    const page = doc.hrefResult({ slug: "intro" }, { search: { page: Number.NaN } })
    expect(Result.isFailure(page) && page.failure).toBeInstanceOf(InvalidSearch)
    // href, which a view calls as it draws, throws that same error.
    expect(() => plain.href({ slug: "." })).toThrow(InvalidRouteParams)
  })))

// From the Effect audit of 454e357: text that makes no segment is a typed failure.
it("refuses an unpaired surrogate as InvalidRouteParams, in the Result and in the Effect", () =>
  Effect.runPromise(Effect.gen(function*() {
    const text = Route.define("/t/:value", { id: "text", params: Schema.Struct({ value: Schema.String }), load: () => Effect.succeed(1) })
    const lone = String.fromCharCode(0xd800)
    const result = text.hrefResult({ value: lone })
    expect(Result.isFailure(result) && result.failure).toBeInstanceOf(InvalidRouteParams)
    const linked = text.link({ value: lone })
    const exit = yield* Effect.exit(linked)
    expect(Exit.isFailure(exit) && exit.cause.reasons[0]?._tag === "Fail" && exit.cause.reasons[0].error).toBeInstanceOf(InvalidRouteParams)
  })))
