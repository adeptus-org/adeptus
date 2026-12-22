import { Effect } from "effect"
import { Page } from "@adeptus/core/web"
import { Button } from "@adeptus/ui/button"
import { Dialog } from "@adeptus/ui/dialog"
import type { Cart } from "../domain/data"
import { BagDrawer } from "../services"
import { cartView } from "../views/cart.view"

// Another page closes the bag, whatever drew it: a link in it, Back, the app.
const closeOnPageRef = Page.ref<HTMLElement>()(
  Effect.fnUntraced(function* (_content, tools) {
    const bag = yield* BagDrawer
    let href = ""
    tools.onPage((page) => {
      if (href && page.href !== href) tools.run(bag.hide)
      href = page.href
    })
  }),
)

/** The header's link to the bag: a plain click opens it over the page instead. */
export const BagToggle = Page.component(
  { uses: { bag: BagDrawer } },
  (props: { readonly quantity: number }, { bag }, { el }) =>
    el(
      "a",
      {
        class: "bag-toggle",
        href: "/cart",
        "aria-haspopup": "dialog",
        on: {
          click: (click) => {
            if (click.metaKey || click.ctrlKey || click.shiftKey || click.altKey || click.button) return
            click.preventDefault()
            return bag.show
          },
        },
      },
      "Bag ",
      el("b", { "data-bag-count": "" }, props.quantity),
    ),
)

/** The bag over the page: open while the level says so, whoever said it. */
export const BagDialog = Page.component(
  {
    uses: { bag: BagDrawer },
    follows: ({ bag }) => ({ open: bag.open }),
    state: () => ({
      dialog: Dialog.local({ id: "bag-drawer" }),
      keepExploring: Button.local({ id: "bag-keep-exploring" }),
    }),
  },
  (props: { readonly cart: Cart }, { bag }, ui, { open }) => {
    const { dialog, keepExploring } = ui.state.value
    // However it closes (Escape, a press outside, its own button), the level is told.
    return dialog.render({ open, onOpenChange: (next) => (next ? bag.show : bag.hide) }, () =>
      ui.el(
        "div",
        { class: "bag-dialog" },
        Dialog.Backdrop(ui, dialog, { attrs: { class: "bag-backdrop" } }),
        Dialog.Content(
          ui,
          dialog,
          {
            attrs: {
              id: "bag-drawer",
              "aria-label": "Shopping bag",
              ref: closeOnPageRef(),
              on: {
                click: (event) => {
                  if (event.target instanceof Element && event.target.closest("a[href]")) return bag.hide
                },
              },
            },
          },
          ui.el(
            "div",
            { class: "bag-panel" },
            cartView(props.cart, ui, {
              close: Dialog.Close(ui, dialog, { attrs: { class: "sy-round-close", "aria-label": "Close bag" } }, "×"),
              keepExploring: keepExploring.render({}, () =>
                Button.Root(
                  ui,
                  keepExploring,
                  { attrs: { class: "sy-inline-link", on: { click: () => bag.hide } } },
                  "Keep exploring ↗",
                ),
              ),
            }),
          ),
        ),
      ),
    )
  },
)
