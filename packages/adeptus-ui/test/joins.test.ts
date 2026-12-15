import { Effect } from "effect"
import type { Page } from "@adeptus/core/web"
import { expect, it } from "vitest"
import { Checkbox, CheckboxGroup, Menu, Menubar, RadioGroup, Toggle, ToggleGroup, Toolbar } from "../src/index"

type Drawn = { readonly tag: string; readonly attrs: Readonly<Record<string, unknown>> }
const recorder = {
  el: (tag: string, attrs: Readonly<Record<string, unknown>>): Drawn => ({ tag, attrs }),
  when: (present: boolean, draw: () => Drawn) => (present ? draw() : undefined),
} as unknown as Page.TemplateUI
const drawn = (element: unknown) => element as Drawn

it("checks a checkbox by its group's value and takes the group's name", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const group = yield* CheckboxGroup.make({ id: "toppings", name: "toppings", defaultValue: ["cheese"] })
        const cheese = yield* Checkbox.make({ id: "cheese", value: "cheese", group })
        const ham = yield* Checkbox.make({ id: "ham", value: "ham", group })
        expect([cheese, ham].map((box) => drawn(Checkbox.Root(recorder, box)).attrs["aria-checked"])).toEqual([
          "true",
          "false",
        ])
        expect(drawn(Checkbox.Input(recorder, ham)).attrs.name).toBe("toppings")
        ham.instance.api.setChecked(true)
        expect(group.instance.api.getValue()).toEqual(["cheese", "ham"])
      }),
    ),
  ))

it("presses a toggle by its group's value", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const group = yield* ToggleGroup.make({ id: "format", defaultValue: ["bold"], multiple: true })
        const bold = yield* Toggle.make({ id: "bold", value: "bold", group })
        const italic = yield* Toggle.make({ id: "italic", value: "italic", group })
        expect([bold, italic].map((toggle) => drawn(Toggle.Root(recorder, toggle)).attrs["aria-pressed"])).toEqual([
          "true",
          "false",
        ])
        italic.instance.api.setPressed(true)
        expect(group.instance.api.getValue()).toEqual(["bold", "italic"])
      }),
    ),
  ))

it("makes a menu's trigger an item of its menubar", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const bar = yield* Menubar.make({ id: "bar" })
        const file = yield* Menu.make({ id: "file", menubar: bar })
        const alone = yield* Menu.make({ id: "alone" })
        expect([file, alone].map((menu) => drawn(Menu.Trigger(recorder, menu)).attrs.role)).toEqual([
          "menuitem",
          undefined,
        ])
      }),
    ),
  ))

it("makes a submenu's trigger an item of its parent menu", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const file = yield* Menu.make({ id: "file" })
        const recent = yield* Menu.make({ id: "recent", parent: file })
        const alone = yield* Menu.make({ id: "alone" })
        expect([recent, alone].map((menu) => drawn(Menu.Trigger(recorder, menu)).attrs.role)).toEqual([
          "menuitem",
          undefined,
        ])
        expect(recent.instance.api.parentMenu()).toBe(file.instance.api)
      }),
    ),
  ))

it("gives a toolbar's toggles, toggle groups and radio groups its one tab stop", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const bar = yield* Toolbar.make({ id: "format" })
        const bold = yield* Toggle.make({ id: "bold", toolbar: bar })
        const italic = yield* Toggle.make({ id: "italic", toolbar: bar })
        const alone = yield* Toggle.make({ id: "alone" })
        expect([bold, italic, alone].map((toggle) => drawn(Toggle.Root(recorder, toggle)).attrs.tabindex)).toEqual([
          "0",
          "-1",
          undefined,
        ])
        const align = yield* ToggleGroup.make({ id: "align", toolbar: bar })
        const left = yield* Toggle.make({ id: "left", value: "left", group: align })
        expect(drawn(Toggle.Root(recorder, left)).attrs.tabindex).toBe("-1")
        const size = yield* RadioGroup.make({ id: "size", toolbar: bar })
        const own = yield* RadioGroup.make({ id: "own" })
        expect(
          [size, own].map(
            (group) => drawn(RadioGroup.Root(recorder, group, { slotProps: { value: "s" } })).attrs.tabindex,
          ),
        ).toEqual(["-1", "0"])
      }),
    ),
  ))

it("disables a toggle with its toolbar", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const bar = yield* Toolbar.make({ id: "off", disabled: true })
        const bold = yield* Toggle.make({ id: "bold", toolbar: bar })
        expect(drawn(Toggle.Root(recorder, bold)).attrs["aria-disabled"]).toBe("true")
      }),
    ),
  ))
