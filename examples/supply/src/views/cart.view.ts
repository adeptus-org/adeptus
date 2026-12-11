import { Page } from "effect-router/web"
import type { Cart } from "../domain/data"
import { bag } from "../routes"
import { formatPrice, giftFor, mountMutationRef, mutationFields, type UI } from "./shared"

function cartLine(ui: UI, line: Cart["lines"][number]) {
  const { el } = ui
  const { product, variantId, quantity, lineId, unitPrice, recipient } = line
  const variant = product.variants.find((v) => v.id === variantId)
  const href = `/products/${encodeURIComponent(product.slug)}?${new URLSearchParams({ variant: variantId })}`
  const limit = quantity >= (variant?.stock ?? quantity)
  return el(
    "li",
    { class: "sy-cart-line", key: lineId },
    el(
      "a",
      { href, class: "sy-cart-thumb", "aria-label": product.name },
      el("img", { src: product.image, alt: "", loading: "lazy" }),
    ),
    el(
      "div",
      { class: "sy-cart-line-main" },
      el(
        "div",
        { class: "sy-cart-line-title" },
        el("a", { href }, product.name),
        el("span", {}, formatPrice.format(unitPrice * quantity)),
      ),
      el("p", {}, variant?.label ?? variantId),
      giftFor(ui, recipient, { class: "sy-recipient" }),
      el(
        "form",
        { method: "post", class: "sy-cart-form", ref: mountMutationRef() },
        ...mutationFields(el, product, variantId, "update"),
        el("input", { type: "hidden", name: "lineId", value: lineId }),
        el(
          "div",
          { class: "sy-stepper" },
          el(
            "button",
            {
              type: "submit",
              name: "quantity",
              value: quantity - 1,
              "aria-label": `Decrease quantity of ${product.name}`,
            },
            "−",
          ),
          el("span", { "aria-label": `Quantity ${quantity}` }, quantity),
          el(
            "button",
            {
              type: "submit",
              name: "quantity",
              value: quantity + 1,
              disabled: limit,
              "data-unavailable": String(limit),
              "aria-label": `Increase quantity of ${product.name}`,
            },
            "+",
          ),
        ),
        el(
          "button",
          { type: "submit", class: "sy-remove", name: "quantity", value: 0, "aria-label": `Remove ${product.name}` },
          "Remove",
        ),
        el("span", { role: "status", "data-form-status": "" }),
      ),
    ),
  )
}

export const cartPage = Page.template(bag, (page, ui) => cartView(page.data, ui))

export function cartView(cart: Cart, ui: UI, options: { overlay?: boolean } = {}) {
  const { el } = ui
  const heading = options.overlay ? "h2" : "h1"
  return el(
    "section",
    { class: options.overlay ? "sy-cart sy-cart-overlay" : "sy-cart sy-cart-page", "data-cart-view": "" },
    el(
      "div",
      { class: "sy-cart-header" },
      el(
        heading,
        { tabindex: -1, "data-router-focus": options.overlay ? undefined : "" },
        "Bag",
        el("sup", {}, cart.quantity),
      ),
      options.overlay
        ? el(
            "button",
            { class: "sy-round-close", type: "button", "data-close-bag": "", "aria-label": "Close bag" },
            "×",
          )
        : el("a", { href: "/", class: "sy-inline-link" }, "Continue browsing ↗"),
    ),
    cart.lines.length
      ? el(
          "div",
          { class: "sy-cart-items" },
          el("ul", {}, ...cart.lines.map((line) => cartLine(ui, line))),
          el(
            "div",
            { class: "sy-cart-total" },
            el("span", {}, "Subtotal"),
            el("strong", {}, formatPrice.format(cart.total)),
          ),
          el("p", { class: "sy-cart-note" }, "Demo store · All prices in USD."),
          el(
            "a",
            { href: "/checkout", class: "sy-checkout-link" },
            "Checkout",
            el("span", { "aria-hidden": "true" }, "→"),
          ),
        )
      : el(
          "div",
          { class: "sy-cart-empty" },
          el("div", { class: "sy-bag-art", "aria-hidden": "true" }, el("i", {}), el("b", {})),
          el("h3", {}, "Your bag is empty"),
          options.overlay
            ? el("button", { type: "button", class: "sy-inline-link", "data-close-bag": "" }, "Keep exploring ↗")
            : el("a", { href: "/", class: "sy-inline-link" }, "Explore the catalog ↗"),
        ),
  )
}
