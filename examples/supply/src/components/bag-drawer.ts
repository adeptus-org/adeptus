import { Effect } from "effect"
import { Page } from "@adeptus/core/web"
import type { Cart } from "../domain/data"
import { BagDrawer } from "../services"
import { cartView } from "../views/cart.view"

const bagDialogRef = Page.ref<HTMLDialogElement>()(
  Effect.fnUntraced(function* (dialog, tools) {
    const bag = yield* BagDrawer
    tools.follow(bag.open, (open) => {
      if (open === dialog.open) return
      if (open) dialog.showModal()
      else dialog.close()
    })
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
export const BagDialog = Page.component({ uses: { bag: BagDrawer } }, (props: { readonly cart: Cart }, { bag }, ui) =>
  ui.el(
    "dialog",
    {
      id: "bag-drawer",
      "aria-label": "Shopping bag",
      on: {
        // However it closes (Escape, its own button), the level is told.
        close: () => bag.hide,
        click: (event) => {
          const target = event.target as Element
          if (target === event.currentTarget || target.closest("[data-close-bag], a[href]")) return bag.hide
        },
      },
      ref: bagDialogRef(),
    },
    ui.el("div", { class: "bag-panel" }, cartView(props.cart, ui, { overlay: true })),
  ),
)
