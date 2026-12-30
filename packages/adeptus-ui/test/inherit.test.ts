import { Effect, Predicate, type Scope } from "effect"
import type { Page } from "@adeptus/core/web"
import { describe, expect, it } from "@effect/vitest"
import { Accordion, Field, Menu, Select, Toast, Tree } from "../src/index"

type Drawn = {
  readonly _tag: string
  readonly tag?: string
  readonly attrs?: Readonly<Record<string, unknown>>
  readonly children?: ReadonlyArray<unknown>
}
// A template UI that keeps the elements a part asks for, as the renderer would get them.
const recorder = {
  el: (tag: string, attrs: Readonly<Record<string, unknown>>, ...children: ReadonlyArray<unknown>) => ({
    _tag: "Element",
    tag,
    attrs,
    children,
  }),
  when: (present: boolean, draw: () => unknown) => (present ? draw() : { _tag: "Fragment", children: [] }),
} as unknown as Page.TemplateUI

const isDrawn = (value: unknown): value is Drawn => Predicate.hasProperty(value, "_tag")

/** Every element drawn for a slot, such as `accordion-trigger`, in document order. */
const slotted = (node: unknown, slot: string): ReadonlyArray<Drawn> => {
  if (!isDrawn(node)) return []
  const own = node.attrs?.["data-slot"] === slot ? [node] : []
  return [...own, ...(node.children ?? []).flatMap((child) => slotted(child, slot))]
}

/** What the server writes of an element: its tag and its text attributes. */
const markup = (node: Drawn | undefined) =>
  node && {
    tag: node.tag,
    attrs: Object.fromEntries(Object.entries(node.attrs ?? {}).filter(([, value]) => typeof value === "string")),
  }

describe("props a part takes from the part it sits in", () => {
  // One draw, as on the server: a part shows what the part it sits in gives it at once, though
  // children are drawn before their parent.
  const first = <H>(make: Effect.Effect<H, never, Scope.Scope>, draw: (handle: H) => unknown) => Effect.map(make, draw)

  it.effect("gives an accordion item's value to its header, trigger and panel", () =>
    Effect.gen(function* () {
      const draw = (explicit: boolean) =>
        first(Accordion.make({ id: "faq", defaultValue: ["shipping"] }), (faq) => {
          const value = explicit ? { slotProps: { value: "shipping" } } : {}
          return faq.render({}, () =>
            Accordion.Root(
              recorder,
              faq,
              {},
              Accordion.Item(
                recorder,
                faq,
                { slotProps: { value: "shipping" } },
                Accordion.Header(recorder, faq, value, Accordion.Trigger(recorder, faq, value, "Shipping")),
                Accordion.Panel(recorder, faq, value, "Orders ship within two days."),
              ),
            ),
          )
        })
      const inherited = yield* draw(false)
      const given = yield* draw(true)
      for (const slot of ["accordion-header", "accordion-trigger", "accordion-panel"]) {
        expect(slotted(inherited, slot).map(markup)).toEqual(slotted(given, slot).map(markup))
      }
      expect(markup(slotted(inherited, "accordion-trigger")[0])?.attrs["aria-expanded"]).toBe("true")
      expect(slotted(inherited, "accordion-panel")).toHaveLength(1)
    }),
  )

  it.effect("draws a trigger disabled by the item around it, whoever gives it the item's value", () =>
    Effect.gen(function* () {
      const faq = yield* Accordion.make({ id: "faq" })
      const disabled = (off: boolean, explicit: boolean) =>
        slotted(
          faq.render({}, () =>
            Accordion.Item(
              recorder,
              faq,
              { slotProps: { value: "shipping", disabled: off } },
              Accordion.Trigger(recorder, faq, explicit ? { slotProps: { value: "shipping" } } : {}, "Shipping"),
            ),
          ),
          "accordion-trigger",
        ).map((trigger) => markup(trigger)?.attrs["data-disabled"])
      for (const explicit of [false, true]) {
        expect(disabled(true, explicit)).toEqual([""])
        expect(disabled(false, explicit)).toEqual([undefined])
      }
    }),
  )

  it.effect("gives a toast's id to its title and close button", () =>
    Effect.gen(function* () {
      const draw = (explicit: boolean) =>
        first(Toast.make({ id: "toasts" }), (toasts) =>
          toasts.render({}, () =>
            Toast.Root(
              recorder,
              toasts,
              { slotProps: { id: "saved" } },
              Toast.Title(recorder, toasts, explicit ? { slotProps: { id: "saved" } } : {}, "Saved"),
              Toast.Close(recorder, toasts, explicit ? { slotProps: { toast: "saved" } } : {}, "Dismiss"),
            ),
          ),
        )
      const inherited = yield* draw(false)
      const given = yield* draw(true)
      for (const slot of ["toast-title", "toast-close"]) {
        expect(slotted(given, slot)).toHaveLength(1)
        expect(slotted(inherited, slot).map(markup)).toEqual(slotted(given, slot).map(markup))
      }
    }),
  )

  it.effect("gives a tree item's value to its label and to the items nested in it", () =>
    Effect.gen(function* () {
      const draw = (explicit: boolean) =>
        first(Tree.make({ id: "files", defaultExpanded: ["src"] }), (files) =>
          files.render({}, () =>
            Tree.Root(
              recorder,
              files,
              { attrs: { "aria-label": "Files" } },
              Tree.Item(
                recorder,
                files,
                { slotProps: { value: "src", branch: true } },
                Tree.Label(recorder, files, explicit ? { slotProps: { value: "src" } } : {}, "src"),
                Tree.Group(
                  recorder,
                  files,
                  explicit ? { slotProps: { value: "src" } } : {},
                  Tree.Item(
                    recorder,
                    files,
                    { slotProps: explicit ? { value: "main.ts", parent: "src" } : { value: "main.ts" } },
                    Tree.Label(recorder, files, explicit ? { slotProps: { value: "main.ts" } } : {}, "main.ts"),
                  ),
                ),
              ),
            ),
          ),
        )
      const inherited = yield* draw(false)
      const given = yield* draw(true)
      // The tab stop goes to the item drawn first. Given its parent by hand, the nested item
      // is drawn before the one around it; waiting for its parent, it is drawn after.
      const placed = (node: Drawn | undefined) => {
        const { tabindex: _, ...attrs } = markup(node)?.attrs ?? {}
        return attrs
      }
      for (const slot of ["tree-item", "tree-label", "tree-group"]) {
        expect(slotted(inherited, slot).map(placed)).toEqual(slotted(given, slot).map(placed))
      }
      expect(slotted(inherited, "tree-item").map((item) => [item.attrs?.["aria-level"], item.attrs?.tabindex])).toEqual(
        [
          ["1", "0"],
          ["2", "-1"],
        ],
      )
    }),
  )

  it.effect("keeps a prop the author gives over the one the part sits in", () =>
    Effect.gen(function* () {
      const faq = yield* Accordion.make({ id: "faq", defaultValue: ["returns"] })
      const drawn = faq.render({}, () =>
        Accordion.Item(
          recorder,
          faq,
          { slotProps: { value: "shipping" } },
          Accordion.Trigger(recorder, faq, { slotProps: { value: "returns" } }, "Returns"),
        ),
      )
      expect(markup(slotted(drawn, "accordion-trigger")[0])?.attrs["aria-expanded"]).toBe("true")
    }),
  )

  it.effect("gives the parts an SDK feature adds what they take from the parts around them", () =>
    Effect.gen(function* () {
      const sort = (explicit: boolean) =>
        first(Menu.make({ id: "sort", defaultOpen: true }), (menu) =>
          menu.render({}, () =>
            Menu.Content(
              recorder,
              menu,
              {},
              Menu.RadioGroup(
                recorder,
                menu,
                { slotProps: { name: "by", value: "date" } },
                ...["name", "date"].map((value) =>
                  Menu.RadioItem(recorder, menu, { slotProps: explicit ? { value, group: "by" } : { value } }, value),
                ),
              ),
            ),
          ),
        )
      const inherited = yield* sort(false)
      const given = yield* sort(true)
      expect(slotted(inherited, "menu-radio-item").map(markup)).toEqual(slotted(given, "menu-radio-item").map(markup))
      expect(slotted(inherited, "menu-radio-item").map((item) => item.attrs?.role)).toEqual([
        "menuitemradio",
        "menuitemradio",
      ])
      for (const drawn of [inherited, given]) {
        expect(slotted(drawn, "menu-radio-item").map((item) => item.attrs?.["aria-checked"])).toEqual(["false", "true"])
      }

      const list = yield* first(Select.make({ id: "country", defaultValue: "fr", defaultOpen: true }), (country) =>
        country.render({}, () =>
          Select.Content(
            recorder,
            country,
            {},
            ...["fr", "de"].map((value) =>
              Select.Item(
                recorder,
                country,
                { slotProps: { value } },
                value,
                Select.ItemIndicator(recorder, country, {}, "✓"),
              ),
            ),
          ),
        ),
      )
      expect(slotted(list, "select-item-indicator")).toHaveLength(1)
    }),
  )

  it.effect("tells a select's trigger that the field around it names it", () =>
    Effect.gen(function* () {
      const field = yield* Field.make({ id: "country-field" })
      const country = yield* Select.make({ id: "country" })
      const trigger = (named?: boolean) =>
        country.render({}, () =>
          Select.Trigger(recorder, country, named === undefined ? {} : { slotProps: { named } }, "Country"),
        )
      const inField = (named?: boolean) =>
        field.render({}, () =>
          Field.Root(recorder, field, {}, Field.Label(recorder, field, {}, "Country"), trigger(named)),
        )
      const labelledBy = (drawn: unknown) =>
        slotted(drawn, "select-trigger").map((node) => node.attrs?.["aria-labelledby"])
      expect(labelledBy(inField())).toEqual([undefined])
      expect(labelledBy(trigger())).toEqual(["country-label"])
      expect(labelledBy(inField(false))).toEqual(["country-label"])
    }),
  )

  it.effect("draws a part given its props by hand where render returns more than one node", () =>
    Effect.gen(function* () {
      const faq = yield* Accordion.make({ id: "faq", defaultValue: ["shipping"] })
      const drawn = faq.render({}, () => [
        Accordion.Trigger(recorder, faq, { slotProps: { value: "shipping" } }, "Shipping"),
      ])
      expect(markup(slotted(drawn[0], "accordion-trigger")[0])?.attrs["aria-expanded"]).toBe("true")
      const files = yield* Tree.make({ id: "files", defaultExpanded: ["src"] })
      const trees = files.render({}, () => [
        Tree.Root(
          recorder,
          files,
          {},
          Tree.Item(
            recorder,
            files,
            { slotProps: { value: "src", branch: true } },
            Tree.Item(recorder, files, { slotProps: { value: "main.ts" } }),
          ),
        ),
      ])
      expect(slotted(trees[0], "tree-item").map((item) => item.attrs?.["aria-level"])).toEqual(["1", "2"])
    }),
  )

  it.effect("finds a menu's indicator by the item it is told it is in, with or without its group", () =>
    Effect.gen(function* () {
      const menu = yield* Menu.make({ id: "sort", defaultOpen: true })
      const indicators = (told: boolean) =>
        slotted(
          menu.render({}, () =>
            Menu.RadioGroup(
              recorder,
              menu,
              { slotProps: { name: "by", value: "date" } },
              ...["name", "date"].map((value) =>
                Menu.RadioItem(
                  recorder,
                  menu,
                  { slotProps: { value } },
                  Menu.ItemIndicator(recorder, menu, {
                    slotProps: { item: "radio-item", itemKey: value, ...(told ? { group: "by" } : {}) },
                  }),
                ),
              ),
            ),
          ),
          "menu-item-indicator",
        )
      expect(indicators(true)).toHaveLength(1)
      expect(indicators(false)).toHaveLength(1)
      const checkbox = menu.render({}, () =>
        Menu.CheckboxItem(
          recorder,
          menu,
          { slotProps: { value: "wrap", checked: true } },
          Menu.ItemIndicator(recorder, menu, { slotProps: { item: "checkbox-item", itemKey: "wrap" } }),
        ),
      )
      expect(slotted(checkbox, "menu-item-indicator")).toHaveLength(1)
    }),
  )

  it.effect("draws a part no part around it gives a prop to with the props it has", () =>
    Effect.gen(function* () {
      const faq = yield* Accordion.make({ id: "faq" })
      const drawn = faq.render({}, () => recorder.el("div", {}, Accordion.Trigger(recorder, faq, {}, "Alone")))
      expect(
        slotted(drawn, "accordion-trigger").map((trigger) => [trigger.tag, trigger.attrs?.["aria-expanded"]]),
      ).toEqual([["button", "false"]])
    }),
  )
})
