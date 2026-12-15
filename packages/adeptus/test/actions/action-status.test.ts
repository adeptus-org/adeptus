import { Schema } from "effect"
import { expect, expectTypeOf, it } from "vitest"
import { ActionStatus } from "../../src"

class Taken extends Schema.TaggedError<Taken>()("Taken", { title: Schema.String }) {}

it("validates a success with its contract and preserves that type in the matcher", () => {
  const status = ActionStatus(Schema.FiniteFromString, Taken)
  const decode = Schema.decodeUnknownSync(status)
  const saved = { _tag: "Succeeded", input: { title: "draft" }, result: "42" }
  expect(
    status.match(decode(saved), {
      Idle: () => "",
      Pending: () => "",
      Invalid: () => "",
      Refused: () => "",
      Failed: () => "",
      Succeeded: ({ result, input }) => {
        expectTypeOf(result).toEqualTypeOf<number>()
        return input.title + " " + result.toFixed()
      },
    }),
  ).toBe("draft 42")
  expect(() => decode({ ...saved, result: "invalid" })).toThrow()
})

it("tells an invalid submission, a refusal of the action's own and a failure apart", () => {
  const status = ActionStatus(Schema.String, Taken)
  const decode = Schema.decodeUnknownSync(status)
  const told = (value: unknown) =>
    status.match(decode(value), {
      Idle: () => "idle",
      Pending: () => "pending",
      Succeeded: () => "saved",
      Invalid: ({ issues }) => issues.map((issue) => issue.path.join(".") + ": " + issue.message).join(", "),
      Refused: ({ error }) => {
        expectTypeOf(error).toEqualTypeOf<Taken>()
        return error.title + " is taken"
      },
      Failed: ({ message }) => message,
    })
  expect(told({ _tag: "Invalid", input: { title: "" }, issues: [{ path: ["title"], message: "Too short" }] })).toBe(
    "title: Too short",
  )
  expect(told({ _tag: "Refused", input: { title: "Atlas" }, error: { _tag: "Taken", title: "Atlas" } })).toBe(
    "Atlas is taken",
  )
  expect(told({ _tag: "Failed", input: {}, message: "Offline" })).toBe("Offline")
  // A refusal holds the action's own declared error, nothing else.
  expect(() => decode({ _tag: "Refused", input: {}, error: "Atlas" })).toThrow()
})
