import { Page } from "effect-router/web"
import type { Cart } from "../domain/data"
import { checkout } from "../routes"
import { formatPrice, giftFor, type UI } from "./shared"

export const checkoutPage = Page.template(checkout, (page, ui) => checkoutView(page.data, ui))

export function checkoutView(cart: Cart, ui: UI) {
  const { el } = ui
  return el(
    "section",
    { class: "sy-cart sy-cart-page sy-checkout", "data-checkout": "" },
    el(
      "div",
      { class: "sy-cart-header" },
      el("h1", { tabindex: -1, "data-router-focus": "" }, "Checkout"),
      el("a", { href: "/cart", class: "sy-inline-link" }, "← Back to bag"),
    ),
    el(
      "p",
      { class: "sy-checkout-intro" },
      "Simulated checkout. You can review your bag here. No payment will be taken.",
    ),
    cart.quantity
      ? el(
          "div",
          { class: "sy-cart-items" },
          el("h2", {}, "Order summary"),
          el(
            "ul",
            {},
            ...cart.lines.map(({ product, variantId, quantity, unitPrice, lineId, recipient }) => {
              const variant = product.variants.find((v) => v.id === variantId)
              return el(
                "li",
                { class: "sy-cart-line", key: lineId },
                el("div", { class: "sy-cart-thumb" }, el("img", { src: product.image, alt: "" })),
                el(
                  "div",
                  { class: "sy-cart-line-main" },
                  el(
                    "div",
                    { class: "sy-cart-line-title" },
                    el("strong", {}, product.name),
                    el("span", {}, formatPrice.format(unitPrice * quantity)),
                  ),
                  el("p", {}, `${variant?.label ?? variantId} · Qty ${quantity}`),
                  giftFor(ui, recipient),
                ),
              )
            }),
          ),
          el(
            "div",
            { class: "sy-cart-total" },
            el("span", {}, "Total"),
            el("strong", {}, formatPrice.format(cart.total)),
          ),
          el("p", { class: "sy-cart-note" }, "USD"),
        )
      : el(
          "div",
          { class: "sy-cart-empty" },
          el("h2", {}, "Your bag is empty"),
          el("a", { href: "/", class: "sy-inline-link" }, "Explore the catalog ↗"),
        ),
  )
}
