import { Context, Effect, Option, Result } from "effect"
import { expect, it } from "@effect/vitest"
import { describe, htmlOf, type TemplateElement } from "@adeptus/core/renderer/template"
import { Page } from "@adeptus/core/web"
import { Button, Field, RadioGroup, Rating, SegmentedControl } from "../src/index"

const html = (markup: TemplateElement) =>
  htmlOf(Result.getOrThrow(describe(markup, { render: Option.none(), cache: Option.none(), prefix: "" })).node)

it("checks only the rendered radio in server HTML without committing the selection", () => {
  const ui = Page.ui(Context.empty())
  const mode = SegmentedControl.local<string>({ id: "mode", name: "mode", value: "plan" })
  const render = (value: string) =>
    mode.render({ value }, () =>
      html(
        ui.el(
          "form",
          {},
          ...["plan", "build"].map((value) => SegmentedControl.Input(ui, mode, { slotProps: { value } })),
        ),
      ),
    )
  const checked = (markup: string) => markup.match(/<input\b[^>]*\schecked=""[^>]*>/g) ?? []
  expect(checked(render("build"))).toEqual([expect.stringContaining('value="build"')])
  expect(checked(render("other"))).toEqual([])
  expect(checked(render("plan"))).toEqual([expect.stringContaining('value="plan"')])
  expect(mode.instance.api.getValue()).toBe("plan")
})

it("uses the rendered selection for radio group and rating inputs too", () => {
  const ui = Page.ui(Context.empty())
  const group = RadioGroup.local({ id: "group", name: "group", value: "a" })
  const rating = Rating.local({ id: "stars", name: "stars", value: 1 })
  expect(
    html(group.render({ value: "b" }, () => RadioGroup.Input(ui, group, { slotProps: { value: "b" } }))),
  ).toContain('checked=""')
  expect(html(rating.render({ value: 2 }, () => Rating.Input(ui, rating, { slotProps: { value: "2" } })))).toContain(
    'checked=""',
  )
})

it("renders the SDK button type on the server and gives explicit attrs the last word", () => {
  const ui = Page.ui(Context.empty())
  const plain = Button.local({ id: "plain" })
  const save = Button.local({ id: "save", type: "submit" })
  expect(html(plain.render({}, () => Button.Root(ui, plain)))).toContain('type="button"')
  expect(html(save.render({}, () => Button.Root(ui, save)))).toContain('type="submit"')
  expect(html(save.render({ type: "reset" }, () => Button.Root(ui, save)))).toContain('type="reset"')
  expect(html(save.render({}, () => Button.Root(ui, save, { attrs: { type: "button" } })))).toContain('type="button"')
})

it.effect("renders scoped submit and reset buttons without repeating type in attrs", () =>
  Effect.gen(function* () {
    const ui = Page.ui(Context.empty())
    for (const type of ["submit", "reset"] as const) {
      const button = yield* Button.make({ id: type, type })
      expect(html(button.render({}, () => Button.Root(ui, button)))).toContain('type="' + type + '"')
    }
  }),
)

it("honors the field error's presence and match rules in server HTML", () => {
  const ui = Page.ui(Context.empty())
  const field = Field.local({ id: "email" })
  const render = (invalid: boolean, disabled = false) =>
    html(
      field.render({ invalid, disabled }, () =>
        Field.Root(
          ui,
          field,
          {},
          Field.Control(ui, field),
          Field.Error(ui, field, {}, "Invalid email"),
          Field.Error(ui, field, { slotProps: { value: "other", match: false } }, "Other error"),
        ),
      ),
    )
  expect(render(false)).not.toContain("Invalid email")
  const failed = render(true)
  expect(failed).toContain("Invalid email")
  expect(failed).not.toContain("Other error")
  expect(render(true, true)).not.toContain("Invalid email")
  expect(render(false)).not.toContain("Invalid email")
})
