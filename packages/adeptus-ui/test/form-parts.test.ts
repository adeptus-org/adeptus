import { Context, Effect, Option, Result } from "effect"
import { describe as suite, expect, it } from "@effect/vitest"
import { describe, htmlOf, type TemplateElement } from "@adeptus/core/renderer/template"
import { Page } from "@adeptus/core/web"
import {
  Autocomplete,
  Button,
  Combobox,
  Command,
  Field,
  Input,
  Listbox,
  Menu,
  RadioGroup,
  Rating,
  SegmentedControl,
  Select,
  Textarea,
  TriggerMenu,
} from "../src/index"

const html = (markup: TemplateElement) =>
  htmlOf(Result.getOrThrow(describe(markup, { render: Option.none(), cache: Option.none(), prefix: "" })).node)

suite("names a group by its own label on the first draw", () => {
  const ui = Page.ui(Context.empty())
  /** Each group's name as the first HTML gives it: the text its `aria-labelledby` points to. */
  const names = (markup: TemplateElement) => {
    const drawn = html(markup)
    return Array.from(drawn.matchAll(/<div[^>]*role="group"[^>]*>/g), ([tag]) => {
      const id = /aria-labelledby="([^"]*)"/.exec(tag)?.[1]
      return id === undefined ? undefined : new RegExp(`id="${id}"[^>]*>([^<]*)<`).exec(drawn)?.[1]
    })
  }
  const named = { slotProps: { id: "g" } }
  const label = { slotProps: { id: "g", group: "g" } }

  it.each<readonly [string, () => TemplateElement]>([
    [
      "Autocomplete",
      () => {
        const c = Autocomplete.local({ id: "c" })
        return ui.el("div", {}, Autocomplete.Group(ui, c, named, Autocomplete.GroupLabel(ui, c, label, "Name")))
      },
    ],
    [
      "Combobox",
      () => {
        const c = Combobox.local({ id: "c" })
        return ui.el("div", {}, Combobox.Group(ui, c, named, Combobox.GroupLabel(ui, c, label, "Name")))
      },
    ],
    [
      "Command",
      () => {
        const c = Command.local({ id: "c" })
        return ui.el("div", {}, Command.Group(ui, c, named, Command.GroupLabel(ui, c, label, "Name")))
      },
    ],
    [
      "Listbox",
      () => {
        const c = Listbox.local({ id: "c" })
        return ui.el("div", {}, Listbox.Group(ui, c, named, Listbox.GroupLabel(ui, c, label, "Name")))
      },
    ],
    [
      "Menu",
      () => {
        const c = Menu.local({ id: "c" })
        return ui.el("div", {}, Menu.Group(ui, c, named, Menu.GroupLabel(ui, c, { slotProps: { group: "g" } }, "Name")))
      },
    ],
    [
      "Menu radio group",
      () => {
        const c = Menu.local({ id: "c" })
        const group = { slotProps: { name: "g" } }
        return ui.el(
          "div",
          {},
          Menu.RadioGroup(ui, c, group, Menu.GroupLabel(ui, c, { slotProps: { group: "g" } }, "Name")),
        )
      },
    ],
    [
      "Select",
      () => {
        const c = Select.local({ id: "c" })
        return ui.el("div", {}, Select.Group(ui, c, named, Select.GroupLabel(ui, c, label, "Name")))
      },
    ],
    [
      "TriggerMenu",
      () => {
        const c = TriggerMenu.local({ id: "c", triggers: [{ char: "@" }] })
        return ui.el("div", {}, TriggerMenu.Group(ui, c, named, TriggerMenu.GroupLabel(ui, c, label, "Name")))
      },
    ],
  ])("%s", (_name, draw) => {
    expect(names(draw())).toEqual(["Name"])
  })

  it("takes no other group's or control's label, and yields to the author's name and id", () => {
    const command = Command.local({ id: "palette" })
    const other = Command.local({ id: "other" })
    const labelOf = (control: typeof command, group: string, attrs = {}) =>
      Command.GroupLabel(ui, control, { slotProps: { id: group, group }, attrs }, group)
    const group = (
      id: string,
      attrs: { readonly "aria-label"?: string },
      ...children: ReadonlyArray<TemplateElement>
    ) => Command.Group(ui, command, { slotProps: { id }, attrs }, ...children)
    const markup = command.render({}, () =>
      Command.List(
        ui,
        command,
        {},
        group("Go to", {}, ui.el("div", {}, labelOf(command, "Go to"))),
        group("Custom", {}, labelOf(command, "Custom", { id: "mine" })),
        group("Outer", {}, labelOf(other, "Outer"), labelOf(command, "Outer")),
        group("Mismatched", {}, labelOf(command, "Elsewhere")),
        group("Unlabelled", {}),
        group("Run", { "aria-label": "Run it" }, labelOf(command, "Run", { id: "run-label" })),
      ),
    )
    expect(names(markup)).toEqual(["Go to", "Custom", "Outer", undefined, undefined, undefined])
    expect(html(markup)).toContain('aria-labelledby="palette-group-Outer"')
  })
})

it.each(["input", "textarea"])("associates the field label with a nested %s before hydration", (tag) => {
  const ui = Page.ui(Context.empty())
  const field = Field.local({ id: "prompt-field", name: "prompt" })
  const input = Input.local({ id: "prompt" })
  const textarea = Textarea.local({ id: "prompt" })
  const markup = html(
    field.render({}, () =>
      Field.Root(
        ui,
        field,
        {},
        Field.Label(ui, field, {}, "Prompt"),
        ui.el(
          "div",
          {},
          tag === "input"
            ? input.render({}, () => Input.Root(ui, input))
            : textarea.render({}, () => Textarea.Root(ui, textarea)),
        ),
      ),
    ),
  )
  expect(markup).toContain('for="prompt-field-control"')
  expect(markup).toContain('id="prompt-field-control"')
})

it.each(["input", "textarea"])("applies field validation and disabled state to a nested %s before hydration", (tag) => {
  const ui = Page.ui(Context.empty())
  const field = Field.local({ id: "email" })
  const input = Input.local({ id: "line" })
  const textarea = Textarea.local({ id: "text" })
  const attrs = { id: "address", "aria-describedby": "hint" }
  const draw = (disabled: boolean) =>
    html(
      field.render({ invalid: true, disabled }, () =>
        Field.Root(
          ui,
          field,
          {},
          Field.Label(ui, field, {}, "Email"),
          tag === "input"
            ? input.render({}, () => Input.Root(ui, input, { attrs }))
            : textarea.render({}, () => Textarea.Root(ui, textarea, { attrs })),
          Field.Description(ui, field, {}, "Work address"),
          Field.Error(ui, field, {}, "Invalid email"),
        ),
      ),
    ).match(/<(?:input|textarea)\b[^>]*>/)?.[0]
  const invalid = draw(false)
  expect(invalid).toContain('aria-invalid="true"')
  expect(invalid).toContain('aria-describedby="hint email-description email-error"')
  const disabled = draw(true)
  expect(disabled).toMatch(/\sdisabled(?:=|\s|>)/)
  expect(disabled).toContain('aria-describedby="hint email-description"')
})

it("keeps a nested input's explicit ID and targets it without rewriting another field", () => {
  const ui = Page.ui(Context.empty())
  const field = Field.local({ id: "outer" })
  const inner = Field.local({ id: "inner" })
  const input = Input.local({ id: "title" })
  const markup = html(
    field.render({}, () =>
      Field.Root(
        ui,
        field,
        {},
        Field.Label(ui, field, {}, "Title"),
        inner.render({}, () =>
          Field.Root(ui, inner, {}, Field.Label(ui, inner, {}, "Other"), Field.Control(ui, inner)),
        ),
        input.render({}, () => Input.Root(ui, input, { attrs: { id: "custom-title" } })),
      ),
    ),
  )
  expect(markup).toContain('for="custom-title"')
  expect(markup).toContain('id="custom-title"')
  expect(markup).not.toContain("outer-description")
  expect(markup).toContain('for="inner-control"')
})

it("associates the native select label with its trigger before hydration", () => {
  const ui = Page.ui(Context.empty())
  const model = Select.local({ id: "model" })
  const markup = html(
    model.render({}, () => Select.Root(ui, model, {}, Select.Label(ui, model, {}, "Model"), Select.Trigger(ui, model))),
  )
  expect(markup).toContain('for="model-trigger"')
  expect(markup).toContain('id="model-trigger"')
})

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
