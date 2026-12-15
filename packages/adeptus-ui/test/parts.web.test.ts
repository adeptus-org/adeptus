// @vitest-environment happy-dom
import { Effect } from "effect"
import { Route, Router } from "@adeptus/core"
import * as Navigation from "@adeptus/core/navigation"
import type { TemplateElement } from "@adeptus/core/renderer/template"
import { Page, WebRouter, start } from "@adeptus/core/web"
import { expect, it } from "vitest"
import { DateInput, Field, type FieldHandle, Input, type InputHandle, readPartState } from "../src/index"

const home = Route.define({ id: "home", load: () => Effect.void })
class Site extends Router.Service<Site>()("test/ui/Parts", Route.tree([{ path: "/", route: home }])) {}

const mount = Effect.fnUntraced(function*(draw: (ui: Page.TemplateUI) => TemplateElement) {
  const app = WebRouter.define({
    router: Site,
    pages: { home: { views: { ready: Page.template(home, (_, ui) => draw(ui)) } } },
  })
  const root = document.createElement("main")
  document.body.append(root)
  yield* Effect.addFinalizer(() => Effect.sync(() => root.remove()))
  yield* Effect.acquireRelease(
    Effect.promise(() => start(app, { root, navigation: Navigation.layerMemory("https://app.test/") })),
    running => Effect.promise(() => running.dispose()),
  )
  return root
})

it("focuses each typed segment of a date input in the browser", () =>
  Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const date = yield* DateInput.make({ id: "focus-date", value: "2026-11-02" })
    const root = yield* mount(ui => date.render({}, () =>
      DateInput.Root(ui, date, { attrs: { "aria-label": "Date" } },
        ...readPartState(date, "root").segments.map(segment => DateInput.Segment(ui, date, { slotProps: { segment } })))))
    const typed = () => Array.from(root.querySelectorAll<HTMLElement>('[role="spinbutton"]'))
    yield* Effect.promise(() => expect.poll(() => typed().length).toBe(3))
    expect(typed().every(segment => segment instanceof HTMLInputElement)).toBe(true)
    for (const segment of ["year", "month", "day"]) {
      date.instance.api.focus(segment)
      expect(document.activeElement).toBe(root.querySelector(`[data-type="${segment}"]`))
    }
  }))))

it.each([
  ["its own control", (ui: Page.TemplateUI, field: FieldHandle) =>
    Field.Control(ui, field, { attrs: { type: "email" } })],
  ["a control of this package inside it", (ui: Page.TemplateUI, _field: FieldHandle, input: InputHandle) =>
    input.render({}, () => Input.Root(ui, input, { attrs: { type: "email" } }))],
] as const)("labels and describes %s, the input people type in", (_name, control) =>
  Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const field = yield* Field.make({ id: "email-field" })
    const input = yield* Input.make({ id: "email" })
    const root = yield* mount(ui => field.render({}, () =>
      Field.Root(ui, field, {},
        Field.Label(ui, field, {}, "Email"),
        control(ui, field, input),
        Field.Description(ui, field, {}, "We never share it."))))
    const wiring = () => {
      const typed = root.querySelector("input")
      return {
        describedBy: typed?.getAttribute("aria-describedby"),
        labelledBy: typed?.getAttribute("aria-labelledby"),
        labelsIt: typed !== null && typed.id !== "" && root.querySelector("label")?.htmlFor === typed.id,
        described: root.querySelectorAll("[aria-describedby]").length,
      }
    }
    yield* Effect.promise(() => expect.poll(wiring).toEqual({
      describedBy: "email-field-description",
      labelledBy: "email-field-label",
      labelsIt: true,
      described: 1,
    }))
  }))))
