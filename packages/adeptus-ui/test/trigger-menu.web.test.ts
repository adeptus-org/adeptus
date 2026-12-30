// @vitest-environment happy-dom
// A trigger menu over each element its input can be, driven by what a person types.
import { settle } from "@ui-sdk/core/testing"
import { Effect } from "effect"
import { Route, Router } from "@adeptus/core"
import * as Navigation from "@adeptus/core/navigation"
import type { TemplateElement } from "@adeptus/core/renderer/template"
import { Page, WebRouter, start } from "@adeptus/core/web"
import { beforeAll, expect, it } from "@effect/vitest"
import { TriggerMenu } from "../src/index"

// happy-dom lacks what the SDK's popups and id lookups use, as in the pattern tests.
beforeAll(() => {
  if (!(document instanceof Document)) {
    Object.defineProperty(globalThis, "Document", { value: Object.getPrototypeOf(HTMLDocument.prototype).constructor })
  }
  HTMLElement.prototype.showPopover ??= function () {}
  HTMLElement.prototype.hidePopover ??= function () {}
  Element.prototype.getAnimations ??= () => []
})

const home = Route.define({ id: "home", load: () => Effect.void })
class Site extends Router.Service<Site>()("test/ui/Joins", Route.tree([{ path: "/", route: home }])) {}

const mount = Effect.fnUntraced(function* (draw: (ui: Page.TemplateUI) => TemplateElement<never, never>) {
  const app = WebRouter.define({
    router: Site,
    pages: { home: { views: { ready: Page.template(home, (_, ui) => draw(ui)) } } },
  })
  const root = document.createElement("main")
  document.body.append(root)
  yield* Effect.addFinalizer(() => Effect.sync(() => root.remove()))
  yield* Effect.acquireRelease(
    Effect.promise(() => start(app, { root, navigation: Navigation.layerMemory("https://app.test/") })),
    (running) => Effect.promise(() => running.dispose()),
  )
  yield* Effect.promise(() => expect.poll(() => root.querySelector("[data-slot]")).not.toBeNull())
  return root
})

// The SDK takes only what a person types, which a script cannot send.
const type = (field: HTMLInputElement | HTMLTextAreaElement, text: string) =>
  Effect.promise(async () => {
    field.focus()
    for (const key of text) {
      field.value += key
      field.setSelectionRange(field.value.length, field.value.length)
      const typed = new InputEvent("input", { bubbles: true, composed: true, data: key })
      Object.defineProperty(typed, "isTrusted", { value: true })
      field.dispatchEvent(typed)
      await settle()
    }
  })

it.live.each(["input", "textarea"] as const)("lists and inserts suggestions typed into its %s", (as) =>
  Effect.gen(function* () {
    const Comment = Page.component(
      {
        state: () => ({ open: false, query: "", menu: TriggerMenu.local({ id: "people", triggers: [{ char: "@" }] }) }),
      },
      (_, __, ui) => {
        const { query, menu } = ui.state.value
        const options = { attrs: { "aria-label": "Comment" } }
        return menu.render(
          {
            onOpenChange: (next) => ui.state.update((s) => ({ ...s, open: next })),
            onQueryChange: (next) => ui.state.update((s) => ({ ...s, query: next })),
          },
          () =>
            ui.el(
              "div",
              {},
              as === "input"
                ? TriggerMenu.Input(ui, menu, options)
                : TriggerMenu.Input(ui, menu, { as: "textarea", attrs: { ...options.attrs, rows: 3 } }),
              TriggerMenu.Content(
                ui,
                menu,
                {},
                TriggerMenu.List(
                  ui,
                  menu,
                  {},
                  ...["ada", "grace"]
                    .filter((value) => value.startsWith(query))
                    .map((value) => TriggerMenu.Item(ui, menu, { slotProps: { value } }, value)),
                ),
              ),
            ),
        )
      },
    )
    const root = yield* mount((ui) => ui.el("div", {}, Comment(ui, {})))
    const field = root.querySelector<HTMLInputElement | HTMLTextAreaElement>("[aria-label=Comment]")
    if (!field) return yield* Effect.die("no field")
    expect(field.localName).toBe(as)
    const text = as === "textarea" ? "Hello\n@gr" : "Hello @gr"
    yield* type(field, text)
    const items = () => [...document.querySelectorAll("[role=option]")].map((item) => item.textContent)
    yield* Effect.promise(() => expect.poll(items).toEqual(["grace"]))
    document.querySelector<HTMLElement>("[role=option]")?.click()
    yield* Effect.promise(() => expect.poll(() => field.value.trimEnd()).toBe(text.replace("@gr", "@grace")))
  }),
)
