import { Schema } from "effect"
import { expect, expectTypeOf, it } from "vitest"
import { ActionStatus } from "../src"

it("validates a success with its contract and preserves that type in the matcher", () => {
  const status = ActionStatus(Schema.FiniteFromString)
  const decode = Schema.decodeUnknownSync(status)
  const saved = { _tag: "Succeeded", input: { title: "draft" }, result: "42" }
  expect(status.match(decode(saved), {
    Idle: () => "",
    Pending: () => "",
    Failed: () => "",
    Succeeded: ({ result, input }) => {
      expectTypeOf(result).toEqualTypeOf<number>()
      return input.title + " " + result.toFixed()
    },
  })).toBe("draft 42")
  expect(() => decode({ ...saved, result: "invalid" })).toThrow()
})
