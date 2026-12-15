// @vitest-environment happy-dom
// Controls the SDK joins to another one, such as a submenu to its menu and a toggle to its
// toolbar, drawn through Adeptus and driven with the keys a person presses.
import { checkPattern, settle } from "@ui-sdk/core/testing"
import { Effect } from "effect"
import { Route, Router } from "@adeptus/core"
import * as Navigation from "@adeptus/core/navigation"
import type { TemplateElement } from "@adeptus/core/renderer/template"
import { Page, WebRouter, start } from "@adeptus/core/web"
import { beforeAll, expect, it } from "vitest"
import { Menu, Toggle, Toolbar } from "../src/index"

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

const press = (key: string) =>
  Effect.promise(async () => {
    document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }))
    await settle()
  })

it(
  "moves between a toolbar's buttons and its toggles with the arrow keys",
  () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const Format = Page.component(
            {
              state: () => {
                const bar = Toolbar.local({ id: "format" })
                return {
                  bar,
                  bold: Toggle.local({ id: "bold", toolbar: bar }),
                  italic: Toggle.local({ id: "italic", toolbar: bar }),
                }
              },
            },
            (_, __, ui) => {
              const { bar, bold, italic } = ui.state.value
              return bar.render({}, () =>
                Toolbar.Root(
                  ui,
                  bar,
                  { attrs: { "aria-label": "Format" } },
                  Toolbar.Button(ui, bar, { slotProps: { id: "cut" } }, "Cut"),
                  bold.render({}, () => Toggle.Root(ui, bold, {}, "Bold")),
                  italic.render({}, () => Toggle.Root(ui, italic, {}, "Italic")),
                ),
              )
            },
          )
          const root = yield* mount((ui) => ui.el("section", {}, Format(ui, {})))
          yield* Effect.promise(settle)
          yield* Effect.promise(() => checkPattern(root, "toolbar"))
        }),
      ),
    ),
  15_000,
)

it(
  "opens a submenu from its trigger in the parent menu and comes back with the arrow keys",
  () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const Actions = Page.component(
            {
              state: () => {
                const menu = Menu.local({ id: "row-actions" })
                return { open: false, moving: false, menu, move: Menu.local({ id: "row-move", parent: menu }) }
              },
            },
            (_, __, ui) => {
              const { open, moving, menu, move } = ui.state.value
              return menu.render(
                {
                  open,
                  onOpenChange: (next) => ui.state.update((s) => ({ ...s, open: next })),
                },
                () =>
                  ui.el(
                    "div",
                    {},
                    Menu.Trigger(ui, menu, {}, "Actions"),
                    Menu.Content(
                      ui,
                      menu,
                      {},
                      Menu.Item(ui, menu, { slotProps: { value: "rename" } }, "Rename"),
                      move.render(
                        {
                          open: moving,
                          onOpenChange: (next) => ui.state.update((s) => ({ ...s, moving: next })),
                        },
                        () =>
                          ui.fragment(
                            Menu.Trigger(ui, move, {}, "Move to"),
                            Menu.Content(
                              ui,
                              move,
                              {},
                              Menu.Item(ui, move, { slotProps: { value: "archive" } }, "Archive"),
                              Menu.Item(ui, move, { slotProps: { value: "trash" } }, "Trash"),
                            ),
                          ),
                      ),
                      Menu.Item(ui, menu, { slotProps: { value: "delete" } }, "Delete"),
                    ),
                  ),
              )
            },
          )
          const root = yield* mount((ui) => ui.el("section", {}, Actions(ui, {})))
          root.querySelector<HTMLElement>("#row-actions-trigger")?.click()
          yield* Effect.promise(settle)
          const parent = root.querySelector<HTMLElement>("#row-actions-content")
          const subTrigger = root.querySelector<HTMLElement>("#row-move-trigger")
          expect(subTrigger?.getAttribute("role")).toBe("menuitem")
          yield* Effect.promise(() => checkPattern(parent ?? root, "menu"))

          subTrigger?.focus()
          yield* press("ArrowRight")
          const submenu = () => root.querySelector<HTMLElement>("#row-move-content")
          yield* Effect.promise(() => expect.poll(() => subTrigger?.getAttribute("aria-expanded")).toBe("true"))
          expect(submenu()?.contains(document.activeElement)).toBe(true)
          yield* press("ArrowLeft")
          yield* Effect.promise(() => expect.poll(() => subTrigger?.getAttribute("aria-expanded")).toBe("false"))
          expect(document.activeElement).toBe(subTrigger)
          expect(parent?.isConnected).toBe(true)
        }),
      ),
    ),
  15_000,
)
