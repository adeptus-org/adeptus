import { Effect, Schema, Option } from "effect"
import { expect, it } from "vitest"
import { Route } from "../../src"
import { match, rootsOf } from "../../src/core/route/Route"

it("href encodes the domain type and match decodes to the same number", () => {
  const route = Route.define({
    id: "p",
    params: Schema.Struct({ id: Schema.FiniteFromString }),
    load: ({ params }) => Effect.succeed(params.id),
  })
  const tree = Route.tree([{ path: "/p/:id", route }])
  const url = tree.href(route, { id: 2.5 })
  // Adapted: matching is an Effect now, since a params schema may be asynchronous.
  const params = Option.getOrNull(Effect.runSync(match(rootsOf(tree), new URL(url, "https://app.test"))))?.params
  expect([url, params]).toEqual(["/p/2.5", { id: 2.5 }])
})
