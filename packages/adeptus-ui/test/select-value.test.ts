import { Effect } from "effect"
import type { Page } from "@adeptus/core/web"
import { expect, it } from "vitest"
import { Select } from "../src/index"

type Drawn = { readonly tag: string; readonly attrs: Readonly<Record<string, unknown>>; readonly children: ReadonlyArray<unknown> }
const recorder = {
  el: (tag: string, attrs: Readonly<Record<string, unknown>>, ...children: ReadonlyArray<unknown>): Drawn =>
    ({ tag, attrs, children }),
} as unknown as Page.TemplateUI

const drawValue = (...children: ReadonlyArray<string>) =>
  Effect.runPromise(Effect.scoped(Effect.map(
    Select.make({ id: "select-1", }),
    handle => Select.Value(recorder, handle, { placeholder: "Pick a fruit" }, ...children) as unknown as Drawn,
  )))

it("draws the placeholder as the value's text before anything is selected", async () => {
  const drawn = await drawValue()
  expect(drawn.children).toEqual(["Pick a fruit"])
  expect(drawn.attrs["data-placeholder"]).toBe("")
})

it("draws the author's children instead of the text", async () => {
  expect((await drawValue("Custom")).children).toEqual(["Custom"])
})
