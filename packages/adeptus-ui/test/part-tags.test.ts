import { Effect, Predicate } from "effect"
import type { Page } from "@adeptus/core/web"
import { afterEach, beforeEach, describe, expect, it, vi } from "@effect/vitest"
import * as UI from "../src/index"

// An absent part draws an empty fragment, with no tag or attributes.
type Drawn = { readonly _tag?: string; readonly tag: string; readonly attrs: Readonly<Record<string, unknown>> }

// A template UI that records the element a part asks for instead of building it.
const recorder = {
  el: (tag: string, attrs: Readonly<Record<string, unknown>>, ...children: ReadonlyArray<unknown>) => ({
    _tag: "Element",
    tag,
    attrs,
    children,
  }),
  when: (present: boolean, draw: () => Drawn) => (present ? draw() : { _tag: "Fragment", children: [] }),
} as unknown as Page.TemplateUI
const shown = (drawn: Drawn | undefined): drawn is Drawn => drawn !== undefined && drawn._tag !== "Fragment"

type PartFn = (ui: Page.TemplateUI, handle: unknown) => Drawn | undefined
type Component = {
  readonly primitive: unknown
  readonly make: (options: { readonly id: string }) => Effect.Effect<unknown, never, never>
} & Readonly<Record<string, unknown>>

const isComponent = (value: unknown): value is Component =>
  Predicate.hasProperty(value, "primitive") && Predicate.hasProperty(value, "make")
const components = Object.entries(UI as Readonly<Record<string, unknown>>).flatMap(([name, value]) =>
  isComponent(value) ? [[name, value] as const] : [],
)

const draw = (component: Component, part: string) =>
  Effect.scoped(
    Effect.map(component.make({ id: `${part}-tags` }), (handle) => (component[part] as PartFn)(recorder, handle)),
  )

describe("part tags", () => {
  it.effect.each([
    ["Input", "Root", "input"],
    ["Textarea", "Root", "textarea"],
    ["NumberInput", "Control", "input"],
    ["OtpInput", "Control", "input"],
    ["PasswordInput", "Control", "input"],
    ["Field", "Control", "input"],
  ] as const)("%s.%s renders <%s>", ([name, part, tag]) =>
    Effect.gen(function* () {
      const drawn = yield* draw(UI[name] as unknown as Component, part)
      expect(drawn?.tag).toBe(tag)
    }),
  )

  it.effect.each([
    [{ id: "pages-linked", pageCount: 5, getHref: (page: number) => `/items?page=${page}` }, "a", true],
    [{ id: "pages-buttons", pageCount: 5 }, "button", false],
  ] as const)("draws pagination steps by whether they link (%#)", ([options, tag, linked]) =>
    Effect.gen(function* () {
      const handle = yield* UI.Pagination.make(options)
      const steps = [UI.Pagination.Next, UI.Pagination.Last].map((part) =>
        (part as unknown as PartFn)(recorder, handle),
      )
      for (const step of steps) {
        expect(step?.tag).toBe(tag)
        expect(step?.attrs.href !== undefined).toBe(linked)
      }
    }),
  )

  // The SDK focuses a typed segment natively and hides the text between segments.
  const withText = {
    el: (tag: string, attrs: Readonly<Record<string, unknown>>, ...children: ReadonlyArray<unknown>) => ({
      tag,
      attrs,
      children,
    }),
  } as unknown as Page.TemplateUI
  type Segment = { readonly editable: boolean; readonly text: string; readonly drawn: unknown }
  it.effect.each([
    [
      "DateInput",
      Effect.map(UI.DateInput.make({ id: "date-segments" }), (handle): ReadonlyArray<Segment> =>
        UI.readPartState(handle, "root").segments.map((segment) => ({
          ...segment,
          drawn: UI.DateInput.Segment(withText, handle, { slotProps: { segment } }),
        })),
      ),
    ],
    [
      "TimeInput",
      Effect.map(UI.TimeInput.make({ id: "time-segments" }), (handle): ReadonlyArray<Segment> =>
        UI.readPartState(handle, "root").segments.map((segment) => ({
          ...segment,
          drawn: UI.TimeInput.Segment(withText, handle, { slotProps: { segment } }),
        })),
      ),
    ],
  ] as const)("draws %s's typed segments as inputs and the text between them as spans", ([_name, segments]) =>
    Effect.gen(function* () {
      const drawn = yield* segments
      expect(drawn.some(({ editable }) => editable)).toBe(true)
      expect(drawn.some(({ editable }) => !editable)).toBe(true)
      expect(
        drawn.map(({ drawn }) => {
          const { tag, children } = drawn as Drawn & { readonly children: ReadonlyArray<unknown> }
          return { tag, children }
        }),
      ).toEqual(
        drawn.map(({ editable, text }) =>
          editable ? { tag: "input", children: [] } : { tag: "span", children: [text] },
        ),
      )
    }),
  )

  // A part the SDK gives an input mode is the element people type into.
  it.effect("renders every typed-into part as a form control", () =>
    Effect.gen(function* () {
      const typed = yield* Effect.forEach(components, ([name, component]) =>
        Effect.forEach(
          Object.keys(component).filter((key) => /^[A-Z]/.test(key)),
          (part) =>
            Effect.map(Effect.exit(draw(component, part)), (exit) =>
              exit._tag === "Success" && shown(exit.value) && "inputmode" in exit.value.attrs
                ? [{ part: `${name}.${part}`, tag: exit.value.tag }]
                : [],
            ),
        ).pipe(Effect.map((found) => found.flat())),
      )
      const parts = typed.flat()
      expect(parts.length).toBeGreaterThan(0)
      expect(parts.filter(({ tag }) => tag !== "input" && tag !== "textarea")).toEqual([])
    }),
  )
})

// Every part of every control, as the server draws it: its element and the
// ARIA it carries before anyone interacts. A change here changes markup apps style.
describe("part catalog", () => {
  // Calendars open on the current month and name it.
  beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2026, 11, 15, 12) }))
  afterEach(() => void vi.useRealTimers())

  const aria = (attrs: Readonly<Record<string, unknown>>) =>
    Object.entries(attrs)
      .filter(
        ([name, value]) =>
          (name === "role" || name.startsWith("aria-")) &&
          value !== undefined &&
          !/^aria-(controls|labelledby|describedby|owns|activedescendant)$/.test(name),
      )
      .map(([name, value]) => `${name}=${String(value)}`)
      .sort()
  const drawWith = (component: Component, part: string, slotProps: object) =>
    Effect.scoped(
      Effect.map(component.make({ id: "catalog" }), (handle) =>
        (component[part] as (ui: Page.TemplateUI, handle: unknown, options: object) => Drawn | undefined)(
          recorder,
          handle,
          { slotProps },
        ),
      ),
    )

  it.effect.each(components)("draws every part of %s", ([_name, component]) =>
    Effect.gen(function* () {
      const parts = Object.keys(component)
        .filter((key) => /^[A-Z]/.test(key))
        .sort()
      expect(parts.length).toBeGreaterThan(0)
      const catalog = yield* Effect.forEach(parts, (part) =>
        Effect.exit(draw(component, part)).pipe(
          Effect.flatMap((exit) =>
            exit._tag === "Success"
              ? Effect.succeed(exit)
              : Effect.exit(drawWith(component, part, { value: "a", index: 0 })),
          ),
          Effect.map((exit) =>
            exit._tag === "Failure"
              ? `${part}: needs its slot props`
              : !shown(exit.value)
                ? `${part}: absent until shown`
                : [`${part}: <${exit.value.tag}>`, ...aria(exit.value.attrs)].join(" "),
          ),
        ),
      )
      expect(catalog).toMatchSnapshot()
    }),
  )
})

describe("tag choices", () => {
  it.effect.each([
    ["NavigationMenu", "Root", "nav"],
    ["NavigationMenu", "List", "ul"],
    ["NavigationMenu", "Item", "li"],
    ["Dialog", "Title", "h2"],
  ] as const)("draws %s.%s as <%s> by default", ([name, part, tag]) =>
    Effect.gen(function* () {
      const drawn = yield* draw(UI[name] as unknown as Component, part)
      expect(drawn?.tag).toBe(tag)
    }),
  )

  it.effect("draws the element a call picks among those that mean the same", () =>
    Effect.gen(function* () {
      const menu = yield* UI.NavigationMenu.make({ id: "nested-menu" })
      const dialog = yield* UI.Dialog.make({ id: "heading-level" })
      const nested = UI.NavigationMenu.Root(recorder, menu, { as: "div" }) as unknown as Drawn
      const title = UI.Dialog.Title(recorder, dialog, { as: "h1", attrs: { class: "title" } }) as unknown as Drawn
      expect([nested.tag, title.tag, title.attrs.class]).toEqual(["div", "h1", "title"])
    }),
  )
})

// These calls are checked by tsc and never executed.
export function tagContracts(ui: Page.TemplateUI, dialog: UI.DialogHandle, toggle: UI.SwitchHandle) {
  UI.Dialog.Title(ui, dialog, { as: "h4" })
  // @ts-expect-error A title is a heading.
  UI.Dialog.Title(ui, dialog, { as: "div" })
  // @ts-expect-error A switch is always a button.
  UI.Switch.Root(ui, toggle, { as: "div" })
}
