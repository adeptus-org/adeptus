import { Effect, Stream, SubscriptionRef } from "effect"
import { Page } from "@adeptus/core/web"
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
  }),
)

/** The document element is outside the app's root: it follows the level's theme from here,
 * for as long as the shop is mounted. Before that, `index.html` applies the kept theme. */
const documentThemeRef = Page.ref<HTMLElement>()((node) =>
  Effect.gen(function* () {
    const theme = yield* Theme
    yield* SubscriptionRef.changes(theme.mode).pipe(
      Stream.runForEach((mode) =>
        Effect.sync(() => {
          node.ownerDocument.documentElement.dataset.theme = mode
        }),
      ),
      Effect.forkScoped,
    )
  }),
)

/** The header's theme button. Follows the level's theme. */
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

/** The root shop layout shell: header, navigation, bag drawer, and main page outlet. */
export const shellView = (page: { readonly data: Cart }, ui: Page.TemplateUI) => {
  const { el } = ui
  return el(
    "div",
    { class: "shop-shell", ref: documentThemeRef() },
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
          {
            class: "shop-menu",
            ref: shopMenuRef(),
            on: {
              keydown: (e) => {
                if (e.key !== "Escape") return
                const menu = e.currentTarget as HTMLDetailsElement
                menu.open = false
                menu.querySelector("summary")?.focus()
              },
            },
          },
          el("summary", {}, "Menu"),
          el(
            "div",
            { class: "shop-menu-list" },
            el("a", { href: "/products/digital-gift-card" }, "Gift cards"),
            el("a", { href: "/about" }, "About"),
            el("a", { href: "/faq" }, "FAQs"),
            el("a", { href: "/terms-of-service" }, "Terms of service"),
          ),
        ),
        BagToggle(ui, { quantity: page.data.quantity }),
      ),
    ),
    BagDialog(ui, { cart: page.data }),
    el("main", { id: "store-page", "data-router-outlet": "" }),
  )
}
