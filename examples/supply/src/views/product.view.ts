import { Effect, Match, Option } from "effect"
import { Form, Navigator, Page, RouterStatus } from "@adeptus/core/web"
import type { ViewTools } from "@adeptus/core/web"
import { Button } from "@adeptus/ui/button"
import { DateInput } from "@adeptus/ui/date-input"
import { Input, Textarea } from "@adeptus/ui/input"
import { readPartState } from "@adeptus/ui/primitive"
import { CloseProductLink, closeProduct } from "../components/close-product-link"
import { productCarousel } from "../components/product-carousel"
import { ProductGallery } from "../components/product-gallery"
import { shop } from "../app"
import type { Catalog, Product } from "../domain/data"
import { collectionHref } from "../links"
import { BagDrawer } from "../services"
import { productBackdrop } from "./catalog-backdrop"
import { fold, formatPrice, formatTitle, mutationFields, type UI } from "./shared"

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

// A successful add opens the bag over the page, whatever drew the button.
const openBagRef = Page.ref<HTMLButtonElement>()(
  Effect.fnUntraced(function* (button, tools) {
    const bag = yield* BagDrawer
    tools.submitState(button, (state) => {
      if (state._tag === "Succeeded") tools.run(bag.show)
    })
  }),
)

interface AddToBagProps {
  readonly available: boolean
  readonly amount: string
}

// Declared rather than inferred: it follows the shop's action, and the shop's pages
// include the product sheet that draws it.
const AddToBagControls: (ui: UI, props: AddToBagProps) => Page.TemplateRoot<RouterStatus, BagDrawer> = Page.component(
  {
    uses: { status: RouterStatus },
    follows: ({ status }) => ({ add: status.action(shop.layout, "add") }),
    state: () => ({ submit: Button.local({ id: "add-to-bag", type: "submit" }) }),
  },
  (props: AddToBagProps, _services, ui, { add }) => {
    const { el } = ui
    const { submit } = ui.state.value
    // The quantity a refused submission sent marks itself invalid and points to why,
    // also on the page the server draws again for a form sent without JavaScript.
    const quantity = Form.field(add, { name: "quantity", id: "buy-quantity" })
    return el(
      "div",
      { class: "sy-buy-controls" },
      el("input", { ...quantity.control, type: "hidden", value: 1 }),
      submit.render({ disabled: !props.available || add._tag === "Pending" }, () =>
        Button.Root(
          ui,
          submit,
          {
            attrs: {
              class: "sy-primary",
              value: "add",
              "data-unavailable": String(!props.available),
              ref: openBagRef(),
            },
          },
          el("span", {}, props.available ? "Add to bag" : "Sold out"),
          el("span", {}, props.amount),
        ),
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

const GIFT_MESSAGE_LIMIT = 200

/** Who a gift card is for. The message counts what it has left as it is typed. */
const GiftFields = Page.component(
  {
    state: () => ({
      left: GIFT_MESSAGE_LIMIT,
      name: Input.local({ id: "gift-recipient-name" }),
      email: Input.local({ id: "gift-recipient-email" }),
      message: Textarea.local({ id: "gift-message" }),
      sendOn: DateInput.local({ id: "gift-send-on", name: "sendOn" }),
    }),
  },
  (_props: {}, _services, ui) => {
    const { el } = ui
    const { left, name, email, message, sendOn } = ui.state.value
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
        name.render({}, () =>
          Input.Root(ui, name, {
            slotProps: { required: true },
            attrs: { type: "text", name: "recipientName", maxlength: 60, autocomplete: "off" },
          }),
        ),
      ),
      el(
        "label",
        {},
        "Recipient email",
        email.render({}, () =>
          Input.Root(ui, email, {
            slotProps: { required: true },
            attrs: { type: "email", name: "recipientEmail", autocomplete: "off" },
          }),
        ),
      ),
      el(
        "label",
        {},
        "Gift message (optional)",
        message.render(
          { onValueChange: (value) => ui.state.update((s) => ({ ...s, left: GIFT_MESSAGE_LIMIT - value.length })) },
          () =>
            Textarea.Root(ui, message, {
              attrs: {
                name: "giftMessage",
                rows: 3,
                maxlength: GIFT_MESSAGE_LIMIT,
                "aria-describedby": "gift-remaining",
              },
            }),
        ),
      ),
      el("small", { id: "gift-remaining" }, `${left} characters remaining`),
      el(
        "div",
        { class: "sy-date-field" },
        el("span", { id: "gift-send-on-label" }, "Send on (optional)"),
        sendOn.render({ min: today.toISOString().slice(0, 10), max: deadline.toISOString().slice(0, 10) }, () =>
          DateInput.Root(
            ui,
            sendOn,
            {
              attrs: {
                class: "sy-date-input",
                "aria-labelledby": "gift-send-on-label",
                "aria-describedby": "gift-delivery",
              },
            },
            ...readPartState(sendOn, "root").segments.map((segment) =>
              DateInput.Segment(ui, sendOn, { slotProps: { segment } }),
            ),
            DateInput.HiddenInput(ui, sendOn),
          ),
        ),
      ),
      el("small", { id: "gift-delivery" }, "Choose a day in the next 90 days. Gift delivery is simulated."),
    )
  },
)

/** The scene behind every product sheet. `slug` is the product drawn under it, by the product page's own params.
 * Escape closes the product from anywhere in it, unless a dialog of its own takes it first. */
const ProductScene = Page.component(
  { uses: { nav: Navigator } },
  (props: { readonly catalog: Catalog; readonly slug: string | undefined }, { nav }, ui) => {
    const { el } = ui
    return el(
      "section",
      {
        class: "sy-product-scene",
        on: {
          keydown: (event) => {
            if (event.key !== "Escape" || event.defaultPrevented) return
            if (event.target instanceof Element && event.target.closest("[role=dialog]")) return
            event.preventDefault()
            return closeProduct(nav)
          },
        },
      },
      productBackdrop(props.catalog, ui, props.slug),
      CloseProductLink(ui, { class: "sy-product-dismiss", tabindex: -1, "aria-hidden": "true" }),
      // The sheet scrolls on its own: another product starts it at its top, a variant leaves it where it is.
      el("div", { class: "sy-product-outlet", "data-router-outlet": "", "data-router-scroll": "product" }),
      productCarousel(props.catalog, ui),
    )
  },
)

export const productSceneView = (catalog: Catalog, slug: string | undefined, ui: UI) =>
  ProductScene(ui, { catalog, slug })

const DetailsFold = fold("product-details")
const DeliveryFold = fold("product-delivery")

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
  const collection = collectionHref(product.collection)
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
      el("a", { href: collection }, formatTitle(product.collection)),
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
          { method: "post", class: "sy-buy" },
          ...mutationFields(el, product, selected?.id ?? "", "add"),
          ui.when(gift, () => GiftFields(ui, {})),
          AddToBagControls(ui, { available: Boolean(available), amount }),
        ),
        DetailsFold(ui, {
          summary: "Object details",
          body: el("ul", {}, ...product.details.map((line) => el("li", {}, line))),
        }),
        DeliveryFold(ui, {
          summary: gift ? "Delivery" : "Shipping and returns",
          body: el(
            "p",
            {},
            gift
              ? "Gift cards in this store are simulated. Your message is kept with the gift in your bag. "
              : "Orders in this store are simulated. ",
            el("a", { href: "/faq" }, "Read the FAQs"),
            ".",
          ),
        }),
        el(
          "a",
          { class: "sy-collection-link", href: collection },
          `Explore ${formatTitle(product.collection)}`,
          el("span", { "aria-hidden": "true" }, "↗"),
        ),
      ),
    ),
  )
}
