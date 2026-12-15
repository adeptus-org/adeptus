// @vitest-environment happy-dom
import { Effect } from "effect"
import { Route, Router } from "@adeptus/core"
import * as Navigation from "@adeptus/core/navigation"
import type { TemplateElement } from "@adeptus/core/renderer/template"
import { Page, WebRouter, start } from "@adeptus/core/web"
import { expect, it } from "vitest"
import { DateInput, readPartState } from "../src/index"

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
