import { Option, Schema } from "effect"
import { Page, SubmitStatus } from "@adeptus/core/web"
import { Collapsible } from "@adeptus/ui/collapsible"
import { SupplyError } from "../api/client"
import type { Cart, Product } from "../domain/data"

export type El = Page.TemplateUI["el"]
export type UI = Page.TemplateUI

export const formatPrice = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
})

export const pageTitle = (heading: string) => `${heading} · Switchyard Supply`

export const formatTitle = (slug: string) =>
  slug
    .split("-")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ")

/**
 * A fold of a product or an information sheet: a disclosure the shopper opens and closes.
 * Each place it is drawn makes its own with a fixed id, the same on the server and in the
 * browser. Its panel stays in the page while closed, so find in page reaches its text.
 */
export const fold = (id: string) =>
  Page.component(
    { state: () => ({ open: false, fold: Collapsible.local({ id }) }) },
    (props: { readonly summary: string; readonly body: Page.TemplateNode }, _services, ui) => {
      const { open, fold } = ui.state.value
      return fold.render({ open, onOpenChange: (next) => ui.state.update((s) => ({ ...s, open: next })) }, () =>
        Collapsible.Root(
          ui,
          fold,
          { attrs: { class: "sy-fold" } },
          Collapsible.Trigger(ui, fold, { attrs: { class: "sy-fold-summary" } }, props.summary),
          Collapsible.Panel(
            ui,
            fold,
            { slotProps: { keepMounted: true, hiddenUntilFound: true }, attrs: { class: "sy-fold-content" } },
            props.body,
          ),
        ),
      )
    },
  )

/** Controls of a component that draws one per item, such as a button per line: each made
 * the first time its key is drawn, with an id of its own, and kept with the component's state. */
export const controls = <H>(make: (id: string) => H) => {
  const made = new Map<string, H>()
  return (id: string): H => {
    const handle = made.get(id) ?? make(id)
    made.set(id, handle)
    return handle
  }
}

/** What a cart line's own write says while it runs and once it ends. */
export const mutationMessage = (state: SubmitStatus) =>
  SubmitStatus.match(state, {
    Idle: () => "",
    Pending: () => "Updating bag…",
    Succeeded: () => "",
    Invalid: () => "Check the line.",
    Refused: ({ error }) => (Schema.is(SupplyError)(error) ? error.message : "The bag could not be updated."),
    Failed: ({ message }) => message,
  })

export function mutationFields(el: El, product: Product, variantId: string, intent: "add" | "update") {
  return [
    el("input", { type: "hidden", name: "intent", value: intent }),
    el("input", { type: "hidden", name: "slug", value: product.slug }),
    el("input", { type: "hidden", name: "variantId", value: variantId }),
  ]
}

/** Who a gift is for, when the line is one. */
export const giftFor = (ui: UI, recipient: Cart["lines"][number]["recipient"], attrs: Page.TemplateAttributes = {}) =>
  ui.option(Option.fromNullishOr(recipient), (to) =>
    ui.el(
      "p",
      attrs,
      `For ${to.name} · ${to.email}`,
      ui.option(Option.fromNullishOr(to.sendOn), (day) => ` · ${day}`),
    ),
  )
