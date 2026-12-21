import { Effect } from "effect"
import { Page } from "@adeptus/core/web"
import { Button } from "@adeptus/ui/button"
import type { Cart } from "../domain/data"
import { controls, formatPrice, giftFor, mutationFields, mutationMessage, type UI } from "./shared"

type Control = "decrease" | "increase" | "remove"

/** A line's own write: which of its buttons sent it while it runs, and what it says. */
interface LineState {
  readonly sending: Control | undefined
  readonly pending: boolean
  readonly message: string
  readonly buttons: (id: string) => ReturnType<typeof Button.local>
}

// Each button tells its line how the write it sends goes. Lock the line for the duration of
// its own write: another line's leaves it alone, and a failed one keeps the controls to retry.
const submitStateRef = Page.ref<
  HTMLButtonElement,
  { readonly control: Control; readonly update: Page.LocalState<LineState>["update"] }
>()((button, { control, update }, tools) =>
  Effect.sync(() =>
    tools.submitState(button, (state) =>
      tools.run(
        update((now) =>
          (state._tag === "Idle" || state._tag === "Succeeded") && now.sending !== control
            ? now
            : {
                ...now,
                sending: state._tag === "Pending" ? control : undefined,
                pending: state._tag === "Pending",
                message: mutationMessage(state),
              },
        ),
      ),
    ),
  ),
)

const CartLine = Page.component(
  {
    state: (): LineState => ({
      sending: undefined,
      pending: false,
      message: "",
      buttons: controls((id) => Button.local({ id, type: "submit" })),
    }),
  },
  (props: { readonly line: Cart["lines"][number]; readonly place: string }, _services, ui) => {
    const { el } = ui
    const { product, variantId, quantity, lineId, unitPrice, recipient } = props.line
    const variant = product.variants.find((v) => v.id === variantId)
    const href = `/products/${encodeURIComponent(product.slug)}?${new URLSearchParams({ variant: variantId })}`
    const limit = quantity >= (variant?.stock ?? quantity)
    const { pending, message, buttons } = ui.state.value
    const submit = (control: Control, value: number, label: string, text: string, unavailable = false) => {
      const button = buttons(`${props.place}-${lineId}-${control}`)
      return button.render({ disabled: pending || unavailable }, () =>
        Button.Root(
          ui,
          button,
          {
            attrs: {
              class: control === "remove" ? "sy-remove" : undefined,
              name: "quantity",
              value,
              "data-unavailable": String(unavailable),
              "aria-label": label,
              ref: submitStateRef({ control, update: ui.state.update }),
            },
          },
          text,
        ),
      )
    }
    return el(
      "li",
      { class: "sy-cart-line" },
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
          { method: "post", class: "sy-cart-form" },
          ...mutationFields(el, product, variantId, "update"),
          el("input", { type: "hidden", name: "lineId", value: lineId }),
          el(
            "div",
            { class: "sy-stepper" },
            submit("decrease", quantity - 1, `Decrease quantity of ${product.name}`, "−"),
            el("span", { "aria-label": `Quantity ${quantity}` }, quantity),
            submit("increase", quantity + 1, `Increase quantity of ${product.name}`, "+", limit),
          ),
          submit("remove", 0, `Remove ${product.name}`, "Remove"),
          el("span", { role: "status", "data-form-status": "" }, message),
        ),
      ),
    )
  },
)

/** How the bag drawn over the page closes: its own close button and a way back to the catalog. */
export interface BagOverlay {
  readonly close: Page.TemplateNode
  readonly keepExploring: Page.TemplateNode
}

export function cartView(cart: Cart, ui: UI, overlay?: BagOverlay) {
  const { el } = ui
  const heading = overlay ? "h2" : "h1"
  return el(
    "section",
    { class: overlay ? "sy-cart sy-cart-overlay" : "sy-cart sy-cart-page", "data-cart-view": "" },
    el(
      "div",
      { class: "sy-cart-header" },
      el(heading, { tabindex: -1, "data-router-focus": overlay ? undefined : "" }, "Bag", el("sup", {}, cart.quantity)),
      overlay ? overlay.close : el("a", { href: "/", class: "sy-inline-link" }, "Continue browsing ↗"),
    ),
    cart.lines.length
      ? el(
          "div",
          { class: "sy-cart-items" },
          el(
            "ul",
            {},
            ...cart.lines.map((line) => CartLine(ui, { key: line.lineId, line, place: overlay ? "bag" : "cart" })),
          ),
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
          overlay ? overlay.keepExploring : el("a", { href: "/", class: "sy-inline-link" }, "Explore the catalog ↗"),
        ),
  )
}
