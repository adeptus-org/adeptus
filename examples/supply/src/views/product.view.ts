import { Effect, Match, Option } from "effect"
import { Form, Page, RouterStatus } from "@adeptus/core/web"
import type { ViewTools } from "@adeptus/core/web"
import { CloseProductLink } from "../components/close-product-link"
import { productCarousel } from "../components/product-carousel"
import { ProductGallery } from "../components/product-gallery"
import { shop } from "../app"
import type { Catalog, Product } from "../domain/data"
import { BagDrawer } from "../services"
import { productBackdrop } from "./catalog-backdrop"
import { fold, formatPrice, formatTitle, mutationFields, type El, type UI } from "./shared"

function mountProduct(node: HTMLElement, tools: ViewTools, signal: AbortSignal) {
  queueMicrotask(() => {
    const document = node.ownerDocument
    const current = new URL(document.URL)
    if (signal.aborted || !node.isConnected || current.pathname !== tools.url.pathname) return
    if (node.dataset.defaultSize && !current.searchParams.has("Size") && !current.searchParams.has("variant")) {
      current.searchParams.set("Size", node.dataset.defaultSize)
      tools.navigate(current.href, { history: "replace" })
    }
  })
}

const mountProductRef = Page.ref<HTMLElement>()((node, tools, signal) =>
  Effect.sync(() => mountProduct(node, tools, signal)),
)

const buyingRef = Page.ref<HTMLFormElement>()(
  Effect.fnUntraced(function* (form, tools) {
    const bag = yield* BagDrawer
    for (const button of form.querySelectorAll<HTMLButtonElement>("button[type=submit]")) {
      tools.submitState(button, (state) => {
        if (state._tag === "Succeeded") tools.run(bag.show)
      })
    }
  }),
)

interface AddToBagProps {
  readonly available: boolean
  readonly amount: string
}

// Declared rather than inferred: it follows the shop's action, and the shop's pages
// include the product sheet that draws it.
const AddToBagControls: (ui: UI, props: AddToBagProps) => Page.TemplateElement<RouterStatus> = Page.component(
  { uses: { status: RouterStatus }, follows: ({ status }) => ({ add: status.action(shop.layout, "add") }) },
  (props: AddToBagProps, _services, { el }, { add }) => {
    // The quantity a refused submission sent marks itself invalid and points to why,
    // also on the page the server draws again for a form sent without JavaScript.
    const quantity = Form.field(add, { name: "quantity", id: "buy-quantity" })
    return el(
      "div",
      { class: "sy-buy-controls" },
      el("input", { ...quantity.control, type: "hidden", value: 1 }),
      el(
        "button",
        {
          class: "sy-primary",
          type: "submit",
          value: "add",
          disabled: !props.available || add._tag === "Pending",
          "data-unavailable": String(!props.available),
        },
        el("span", {}, props.available ? "Add to bag" : "Sold out"),
        el("span", {}, props.amount),
      ),
      el(
        "span",
        { role: "status", "data-form-status": "" },
        Match.valueTags(add, {
          Idle: () => "",
          Pending: () => "Updating bag…",
          Succeeded: () => "",
          Invalid: () => "Choose a size and quantity.",
          Refused: ({ error }) => error.message,
          Failed: ({ message }) => message,
        }),
      ),
      el(
        "span",
        { id: quantity.messageId, class: "sy-field-issue", hidden: !quantity.invalid },
        quantity.issues.map((issue) => issue.message).join(" "),
      ),
    )
  },
)

function giftFields(el: El) {
  const today = new Date()
  const deadline = new Date(today)
  deadline.setUTCDate(deadline.getUTCDate() + 90)
  return el(
    "fieldset",
    { class: "sy-gift-fields" },
    el("legend", {}, "Gift recipient"),
    el(
      "label",
      {},
      "Recipient name",
      el("input", { type: "text", name: "recipientName", required: true, maxlength: 60, autocomplete: "off" }),
    ),
    el(
      "label",
      {},
      "Recipient email",
      el("input", { type: "email", name: "recipientEmail", required: true, autocomplete: "off" }),
    ),
    el(
      "label",
      {},
      "Gift message (optional)",
      el("textarea", {
        name: "giftMessage",
        rows: 3,
        maxlength: 200,
        "aria-describedby": "gift-remaining",
        on: {
          input: (e) => {
            const input = e.currentTarget as HTMLTextAreaElement
            const count = input.ownerDocument.getElementById("gift-remaining")
            if (count) count.textContent = `${200 - input.value.length} characters remaining`
          },
        },
      }),
    ),
    el("small", { id: "gift-remaining" }, "200 characters remaining"),
    el(
      "label",
      {},
      "Send on (optional)",
      el("input", {
        type: "date",
        name: "sendOn",
        min: today.toISOString().slice(0, 10),
        max: deadline.toISOString().slice(0, 10),
        "aria-describedby": "gift-delivery",
      }),
    ),
    el("small", { id: "gift-delivery" }, "Choose a day in the next 90 days. Gift delivery is simulated."),
  )
}

/** The scene behind every product sheet. `slug` is the product drawn under it, by the product page's own params. */
export function productSceneView(catalog: Catalog, slug: string | undefined, ui: UI) {
  const { el } = ui
  return el(
    "section",
    { class: "sy-product-scene" },
    productBackdrop(catalog, ui, slug),
    CloseProductLink(ui, { class: "sy-product-dismiss", tabindex: -1, "aria-hidden": "true" }),
    // The sheet scrolls on its own: another product starts it at its top, a variant leaves it where it is.
    el("div", { class: "sy-product-outlet", "data-router-outlet": "", "data-router-scroll": "product" }),
    productCarousel(catalog, slug, ui),
  )
}

export function productView(product: Product, url: URL, ui: UI) {
  const { el } = ui
  const option = product.optionName
  const variants = product.variants
  const choice = url.searchParams.get(option) ?? url.searchParams.get("variant")
  const selected =
    variants.find((v) => v.id === choice || v.label === choice) ?? variants.find((v) => v.stock > 0) ?? variants[0]
  const available = selected && selected.stock > 0
  const amount = formatPrice.format(selected?.price ?? product.price)
  const gift = option === "Value"
  const collectionHref = `/collections/${encodeURIComponent(product.collection)}`
  return el(
    "article",
    {
      key: product.slug,
      class: "sy-product",
      "data-product": product.slug,
      "data-default-size": option === "Size" && variants.length > 1 ? selected?.label : undefined,
      ref: mountProductRef(),
    },
    el(
      "nav",
      { class: "sy-crumb", "aria-label": "Product navigation" },
      CloseProductLink(ui, {
        "data-close-product": "",
        "aria-label": `Close ${product.name}`,
        label: "← Back to catalog",
      }),
      el("a", { href: collectionHref }, formatTitle(product.collection)),
    ),
    el(
      "div",
      { class: "sy-product-grid" },
      el(
        "section",
        { class: "sy-spec" },
        el(
          "div",
          { class: "sy-product-title" },
          el("p", { class: "sy-category" }, formatTitle(product.category)),
          el("h1", { tabindex: -1, "data-router-focus": "" }, product.name),
          el("p", { class: "sy-price" }, amount),
        ),
        ProductGallery(ui, { product }),
        el("p", { class: "sy-description" }, product.description),
        ui.option(Option.fromNullishOr(selected), (selected) =>
          el(
            "fieldset",
            { class: "sy-variants" },
            el("legend", {}, option, el("span", {}, selected.label)),
            ...variants.map((v) =>
              el(
                "a",
                {
                  key: v.id,
                  class: "sy-option",
                  href: `${url.pathname}?${new URLSearchParams({ [option]: v.label })}`,
                  "aria-current": v.id === selected.id ? "true" : undefined,
                  "data-stock": v.stock > 0 ? "available" : "sold-out",
                  "aria-label": v.stock > 0 ? v.label : `${v.label} — Sold out`,
                  "data-router-history": "replace",
                },
                v.label,
              ),
            ),
          ),
        ),
        el(
          "form",
          { method: "post", class: "sy-buy", ref: buyingRef() },
          ...mutationFields(el, product, selected?.id ?? "", "add"),
          ui.when(gift, () => giftFields(el)),
          AddToBagControls(ui, { available: Boolean(available), amount }),
        ),
        fold(el, "Object details", el("ul", {}, ...product.details.map((line) => el("li", {}, line)))),
        fold(
          el,
          gift ? "Delivery" : "Shipping and returns",
          el(
            "p",
            {},
            gift
              ? "Gift cards in this store are simulated. Your message is kept with the gift in your bag. "
              : "Orders in this store are simulated. ",
            el("a", { href: "/faq" }, "Read the FAQs"),
            ".",
          ),
        ),
        el(
          "a",
          { class: "sy-collection-link", href: collectionHref },
          `Explore ${formatTitle(product.collection)}`,
          el("span", { "aria-hidden": "true" }, "↗"),
        ),
      ),
    ),
  )
}
