import { Effect } from "effect"
import { Page } from "effect-router/web"
import type { Cart, Catalog } from "../domain/data"
import { shell } from "../routes"
import { BagDrawer, CatalogLayout, Panels, Theme } from "../services"
import type { Panel } from "../services"
import { catalogView } from "../views/catalog.view"
import { stickerView } from "../views/stickers.view"
import { cartView } from "../views/cart.view"

const brand = (el: Page.TemplateUI["el"]) =>
  el(
    "a",
    { class: "sy-brand", href: "/", "aria-label": "Switchyard Supply home" },
    el("span", { class: "sy-mark", "aria-hidden": "true" }, "S"),
    el("span", {}, "Switchyard", el("b", {}, "Supply")),
  )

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

const shopMenuRef = Page.ref<HTMLDetailsElement>()((menu, tools, signal) =>
  Effect.sync(() => {
    tools.onPage(() => {
      menu.open = false
    })
    menu.ownerDocument.addEventListener(
      "pointerdown",
      (e) => {
        if (!menu.contains(e.target as Node)) menu.open = false
      },
      { signal },
    )
    menu.addEventListener(
      "keydown",
      (e) => {
        if (e.key === "Escape") {
          menu.open = false
          menu.querySelector("summary")?.focus()
        }
      },
      { signal },
    )
  }),
)

/** The header's theme button. Follows the level's theme; `shop`'s `Page.head` keeps `<html data-theme>` in sync. */
export const ThemeButton = Page.component(
  { uses: { theme: Theme }, follows: ({ theme }) => ({ mode: theme.mode }) },
  (_props: {}, { theme }, { el }, { mode }) =>
    el(
      "button",
      {
        type: "button",
        class: "theme-button",
        "aria-label": "Toggle dark theme",
        "aria-pressed": String(mode === "dark"),
        on: { click: () => theme.toggle },
      },
      "◐",
    ),
)

/** A button that opens one of the document's panels: in the menu, and on the error screen. */
export const PanelButton = Page.component(
  { uses: { panels: Panels } },
  (props: { readonly panel: Panel; readonly label: string }, { panels }, { el }) =>
    el("button", { type: "button", on: { click: () => panels.open(props.panel) } }, props.label),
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

/** The root shop layout shell: header, navigation, bag drawer, and main page outlet. */
export const shellView = Page.template(shell, (page, ui) => {
  const { el } = ui
  return el(
    "div",
    { class: "shop-shell" },
    el(
      "header",
      { class: "sy-header" },
      brand(el),
      el(
        "nav",
        { class: "sy-nav", "aria-label": "Store" },
        el("a", { href: "/search" }, "Search"),
        ThemeButton(ui, {}),
        el(
          "details",
          { class: "shop-menu", ref: shopMenuRef() },
          el("summary", {}, "Menu"),
          el(
            "div",
            { class: "shop-menu-list" },
            el("a", { href: "/products/digital-gift-card" }, "Gift cards"),
            el("a", { href: "/about" }, "About"),
            el("a", { href: "/faq" }, "FAQs"),
            el("a", { href: "/terms-of-service" }, "Terms of service"),
            PanelButton(ui, { panel: "signup", label: "Mailing list" }),
            PanelButton(ui, { panel: "network", label: "Network lab" }),
          ),
        ),
        BagToggle(ui, { quantity: page.data.quantity }),
      ),
    ),
    BagDialog(ui, { cart: page.data }),
    el("main", { id: "store-page", "data-router-outlet": "" }),
  )
})

/** A catalog, laid out as the level says: every catalog on screen follows the same choice. */
export const CatalogFloor = Page.component(
  { uses: { layout: CatalogLayout } },
  (props: { readonly data: Catalog; readonly url: URL }, { layout }, ui) =>
    catalogView(props.data, props.url, ui, layout),
)

/** The sticker floor, laid out with the same level layout service. */
export const StickerFloor = Page.component(
  { uses: { layout: CatalogLayout } },
  (props: { readonly data: Catalog; readonly url: URL }, { layout }, ui) =>
    stickerView(props.data, props.url, ui, layout),
)
