import { Effect, Option, Schema } from "effect"
import { Page, SubmitStatus } from "@adeptus/core/web"
import { SupplyError } from "../api/client"
import type { ViewTools } from "@adeptus/core/web"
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

export function fold(el: El, text: string, body: Page.TemplateNode) {
  return el("details", { class: "sy-fold" }, el("summary", {}, text), el("div", { class: "sy-fold-content" }, body))
}

export function closeOnEscape(node: HTMLElement, _tools: ViewTools, signal: AbortSignal) {
  node.ownerDocument.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Escape" || event.defaultPrevented || node.ownerDocument.querySelector("dialog:modal")) return
      if ((event.target as Element | null)?.closest(".shop-menu")) return
      const close =
        node.closest(".sy-product-scene")?.querySelector<HTMLAnchorElement>(".sy-product-dismiss") ??
        node.querySelector<HTMLAnchorElement>("[data-close-sheet]")
      if (close) {
        event.preventDefault()
        close.click()
      }
    },
    { signal },
  )
}

export const closeOnEscapeRef = Page.ref<HTMLElement>()((node, tools, signal) =>
  Effect.sync(() => closeOnEscape(node, tools, signal)),
)

export function mountMutation(form: HTMLElement, tools: ViewTools) {
  const status = form.querySelector<HTMLElement>("[data-form-status]")!
  const buttons = [...form.querySelectorAll<HTMLButtonElement>("button[type=submit]")]
  // Lock this line for the duration of its own write. A failed write keeps the controls available to retry.
  let submitting: HTMLButtonElement | undefined
  for (const button of buttons) {
    tools.submitState(button, (state) => {
      if ((state._tag === "Idle" || state._tag === "Succeeded") && submitting !== button) return
      submitting = state._tag === "Pending" ? button : undefined
      for (const control of buttons)
        control.disabled = state._tag === "Pending" || control.dataset.unavailable === "true"
      status.textContent = SubmitStatus.match(state, {
        Idle: () => "",
        Pending: () => "Updating bag…",
        Succeeded: () => "",
        Invalid: () => "Check the line.",
        Refused: ({ error }) => (Schema.is(SupplyError)(error) ? error.message : "The bag could not be updated."),
        Failed: ({ message }) => message,
      })
    })
  }
}

export const mountMutationRef = Page.ref<HTMLFormElement>()((form, tools) =>
  Effect.sync(() => mountMutation(form, tools)),
)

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
