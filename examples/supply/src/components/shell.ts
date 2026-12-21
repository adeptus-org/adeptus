import { Page } from "@adeptus/core/web"
import { Button } from "@adeptus/ui/button"
import { Popover } from "@adeptus/ui/popover"
import type { Cart } from "../domain/data"
import { Theme } from "../services"
import { BagDialog, BagToggle } from "./bag-drawer"

const brand = (el: Page.TemplateUI["el"]) =>
  el(
    "a",
    { class: "sy-brand", href: "/", "aria-label": "Switchyard Supply home" },
    el("span", { class: "sy-mark", "aria-hidden": "true" }, "S"),
    el("span", {}, "Switchyard", el("b", {}, "Supply")),
  )

/** The header's menu of store pages. A press outside, Escape or one of its links closes it. */
const ShopMenu = Page.component(
  { state: () => ({ open: false, menu: Popover.local({ id: "shop-menu" }) }) },
  (_props: {}, _services, ui) => {
    const { el } = ui
    const { open, menu } = ui.state.value
    const setOpen = (next: boolean) => ui.state.update((s) => ({ ...s, open: next }))
    return menu.render({ open, onOpenChange: setOpen }, () =>
      el(
        "div",
        { class: "shop-menu" },
        Popover.Trigger(ui, menu, { attrs: { class: "shop-menu-toggle" } }, "Menu"),
        Popover.Content(
          ui,
          menu,
          {
            slotProps: { side: "bottom", align: "end", sideOffset: 15 },
            attrs: {
              class: "shop-menu-list",
              "aria-label": "Store pages",
              on: {
                click: (event) => {
                  if (event.target instanceof Element && event.target.closest("a[href]")) return setOpen(false)
                },
              },
            },
          },
          el("a", { href: "/products/digital-gift-card" }, "Gift cards"),
          el("a", { href: "/about" }, "About"),
          el("a", { href: "/faq" }, "FAQs"),
          el("a", { href: "/terms-of-service" }, "Terms of service"),
        ),
      ),
    )
  },
)

/** The header's theme button. Follows the level's theme. */
export const ThemeButton = Page.component(
  {
    uses: { theme: Theme },
    follows: ({ theme }) => ({ mode: theme.mode }),
    state: () => ({ toggle: Button.local({ id: "theme-toggle" }) }),
  },
  (_props: {}, { theme }, ui, { mode }) => {
    const { toggle } = ui.state.value
    return toggle.render({}, () =>
      Button.Root(
        ui,
        toggle,
        {
          attrs: {
            class: "theme-button",
            "aria-label": "Toggle dark theme",
            "aria-pressed": String(mode === "dark"),
            on: { click: () => theme.toggle },
          },
        },
        "◐",
      ),
    )
  },
)

/** The root shop layout shell: header, navigation, bag drawer, and main page outlet. It draws
 * the level's theme on itself; the stylesheet lets it win over the one `index.html` put on the
 * document element for the first paint. */
const ShopShell = Page.component(
  { uses: { theme: Theme }, follows: ({ theme }) => ({ mode: theme.mode }) },
  (props: { readonly cart: Cart }, _services, ui, { mode }) => {
    const { el } = ui
    return el(
      "div",
      { class: "shop-shell", "data-theme": mode },
      el(
        "header",
        { class: "sy-header" },
        brand(el),
        el(
          "nav",
          { class: "sy-nav", "aria-label": "Store" },
          el("a", { href: "/search" }, "Search"),
          ThemeButton(ui, {}),
          ShopMenu(ui, {}),
          BagToggle(ui, { quantity: props.cart.quantity }),
        ),
      ),
      BagDialog(ui, { cart: props.cart }),
      el("main", { id: "store-page", "data-router-outlet": "" }),
    )
  },
)

export const shellView = (page: { readonly data: Cart }, ui: Page.TemplateUI) => ShopShell(ui, { cart: page.data })
