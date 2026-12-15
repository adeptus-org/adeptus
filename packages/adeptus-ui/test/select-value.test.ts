import { Effect } from "effect"
import type { Page } from "@adeptus/core/web"
import { expect, it } from "@effect/vitest"
import { Select } from "../src/index"

type Drawn = {
  readonly tag: string
  readonly attrs: Readonly<Record<string, unknown>>
  readonly children: ReadonlyArray<unknown>
}
const recorder = {
  el: (tag: string, attrs: Readonly<Record<string, unknown>>, ...children: ReadonlyArray<unknown>): Drawn => ({
    tag,
    attrs,
    children,
  }),
} as unknown as Page.TemplateUI

const drawValue = (...children: ReadonlyArray<string>) =>
  Effect.map(
    Select.make({ id: "select-1" }),
    (handle) => Select.Value(recorder, handle, { placeholder: "Pick a fruit" }, ...children) as unknown as Drawn,
  )

it.effect("draws the placeholder as the value's text before anything is selected", () =>
  Effect.gen(function* () {
    const drawn = yield* drawValue()
    expect(drawn.children).toEqual(["Pick a fruit"])
    expect(drawn.attrs["data-placeholder"]).toBe("")
  }),
)

it.effect("draws the author's children instead of the text", () =>
  Effect.gen(function* () {
    expect((yield* drawValue("Custom")).children).toEqual(["Custom"])
  }),
)

// A select owned by one component draws its value the same way.
it("draws a local select's value", () => {
  const select = Select.local({ id: "select-local" })
  const drawn = select.render(
    { value: null },
    () => Select.Value(recorder, select, { placeholder: "Pick a fruit" }) as unknown as Drawn,
  )
  expect(drawn.children).toEqual(["Pick a fruit"])
  expect(drawn.attrs["data-placeholder"]).toBe("")
})
