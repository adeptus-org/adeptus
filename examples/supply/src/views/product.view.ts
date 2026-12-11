import { Effect, Option } from "effect"
import { Page } from "effect-router/web"
import type { ViewTools } from "effect-router/web"
import type { Catalog, Product } from "../domain/data"
import { product, productScene } from "../routes"
import { BagDrawer, GalleryArtwork } from "../services"
import { productBackdrop } from "./catalog-backdrop"
import { closesProduct } from "./product-return"
import {
  closeOnEscape,
  fold,
  formatPrice,
  formatTitle,
  mountMutation,
  mutationFields,
  type El,
  type UI,
} from "./shared"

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

function mountCarousel(node: HTMLElement, tools: ViewTools, signal: AbortSignal) {
  closeOnEscape(node, tools, signal)
  const track = node.querySelector<HTMLElement>(".sy-carousel-track")!
  const links = [...track.querySelectorAll<HTMLAnchorElement>("[data-carousel-product]")]
  const previous = node.querySelector<HTMLAnchorElement>("[data-previous-product-link]")!
  const next = node.querySelector<HTMLAnchorElement>("[data-next-product-link]")!
  const window = node.ownerDocument.defaultView!
  let active: HTMLAnchorElement | undefined
  let pending: HTMLAnchorElement | undefined
  function step(control: HTMLAnchorElement, index: number, label: string) {
    const link = links[(index + links.length) % links.length]!
    control.href = link.href
    control.setAttribute("aria-label", label + " " + link.title)
  }
  function pointAt(selected: HTMLAnchorElement, animate: boolean) {
    const index = links.indexOf(selected)
    step(previous, index - 1, "Previous product:")
    step(next, index + 1, "Next product:")
    window.requestAnimationFrame(() => {
      if (signal.aborted || (pending ?? active) !== selected) return
      const viewport = track.getBoundingClientRect()
      const item = selected.getBoundingClientRect()
      const offset = item.left < viewport.left ? item.left - viewport.left : Math.max(0, item.right - viewport.right)
      if (offset)
        track.scrollBy({
          left: offset,
          behavior: animate && !window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "smooth" : "instant",
        })
    })
  }
  tools.onPage((page) => {
    const path = new URL(page.href, node.ownerDocument.baseURI).pathname
    const selected = links.find((link) => link.pathname === path)
    if (selected === active) return
    active?.removeAttribute("aria-current")
    const animate = !!active
    active = selected
    if (selected) {
      selected.setAttribute("aria-current", "page")
      if (!pending) pointAt(selected, animate)
    }
  })
  for (const link of links) {
    tools.linkState(link.href, (state) => {
      if (state._tag === "Loading") {
        pending = link
        link.setAttribute("aria-busy", "true")
        pointAt(link, true)
      } else {
        link.removeAttribute("aria-busy")
        if (pending !== link) return
        pending = undefined
        if (active) pointAt(active, true)
      }
    })
  }
  track.addEventListener(
    "keydown",
    (event) => {
      const index = links.indexOf(event.target as HTMLAnchorElement)
      if (index < 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
      let target: number
      switch (event.key) {
        case "ArrowLeft":
          target = (index + links.length - 1) % links.length
          break
        case "ArrowRight":
          target = (index + 1) % links.length
          break
        case "Home":
          target = 0
          break
        case "End":
          target = links.length - 1
          break
        default:
          return
      }
      event.preventDefault()
      links[target]!.focus()
    },
    { signal },
  )
}

const mountProductRef = Page.ref<HTMLElement>()((node, tools, signal) =>
  Effect.sync(() => mountProduct(node, tools, signal)),
)

const mountCarouselRef = Page.ref<HTMLElement>()((node, tools, signal) =>
  Effect.sync(() => mountCarousel(node, tools, signal)),
)

const giftMessageRef = Page.ref<HTMLTextAreaElement>()((input, _tools, signal) =>
  Effect.sync(() => {
    const count = input.ownerDocument.getElementById("gift-remaining")
    const update = () => {
      if (count) count.textContent = `${200 - input.value.length} characters remaining`
    }
    update()
    input.addEventListener("input", update, { signal })
  }),
)

type Show = GalleryArtwork["Service"]["show"]
const galleryRef = Page.ref<HTMLElement>()(
  Effect.fnUntraced(function* (node, tools, signal) {
    const gallery = yield* GalleryArtwork
    mountGallery(node, tools, signal, gallery.show)
  }),
)

function mountGallery(node: HTMLElement, tools: ViewTools, signal: AbortSignal, show: Show) {
  const plate = node.querySelector<HTMLButtonElement>("[data-plate]")!
  const dialog = node.querySelector<HTMLDialogElement>("dialog")!
  const status = node.querySelector<HTMLElement>("[data-gallery-status]")!
  const views = [...node.querySelectorAll<HTMLButtonElement>("[data-view]")]
  let active = 0
  const select = (index: number) => {
    active = (index + views.length) % views.length
    const view = views[active]!
    node.dataset.framing = view.dataset.view
    for (const image of node.querySelectorAll<HTMLImageElement>(".sy-plate img, .sy-lightbox img")) {
      image.src = view.dataset.image!
      image.alt = view.getAttribute("aria-label")!
    }
    for (const [i, button] of views.entries()) button.setAttribute("aria-pressed", String(i === active))
    // The floor behind the sheet follows: it is the scene's to say, not this view's to reach.
    tools.run(
      show({ slug: node.dataset.galleryProduct!, image: view.dataset.image!, detail: view.dataset.view === "detail" }),
    )
    status.textContent = `${active + 1} / ${views.length}`
  }
  for (const [i, button] of views.entries()) button.addEventListener("click", () => select(i), { signal })
  for (const step of node.querySelectorAll<HTMLButtonElement>("[data-gallery-step]")) {
    step.addEventListener("click", () => select(active + Number(step.dataset.galleryStep)), { signal })
  }
  node.addEventListener(
    "keydown",
    (e) => {
      if (dialog.open || !["ArrowLeft", "ArrowRight"].includes(e.key)) return
      e.preventDefault()
      select(active + (e.key === "ArrowRight" ? 1 : -1))
    },
    { signal },
  )
  let startX = 0
  let startY = 0
  let swiped = false
  plate.addEventListener(
    "pointerdown",
    (e) => {
      startX = e.clientX
      startY = e.clientY
      swiped = false
    },
    { signal },
  )
  plate.addEventListener(
    "pointerup",
    (e) => {
      const distance = e.clientX - startX
      swiped = Math.abs(distance) > 45 && Math.abs(distance) > Math.abs(e.clientY - startY)
      if (swiped) select(active + (distance < 0 ? 1 : -1))
    },
    { signal },
  )
  plate.addEventListener(
    "click",
    () => {
      if (!swiped) dialog.showModal()
      swiped = false
    },
    { signal },
  )
  dialog.querySelector("button")!.addEventListener("click", () => dialog.close(), { signal })
  dialog.addEventListener(
    "click",
    (e) => {
      if (e.target === dialog) dialog.close()
    },
    { signal },
  )
  signal.addEventListener(
    "abort",
    () => {
      if (dialog.open) dialog.close()
    },
    { once: true },
  )
}

function gallery(el: El, product: Product) {
  const views = product.images.map((image, index) => ({
    image,
    label: index === 0 ? "Overview" : `Angle ${index + 1}`,
    framing: "overview",
  }))
  views.push({ image: product.image, label: "Detail", framing: "detail" })
  return el(
    "section",
    {
      class: "sy-gallery",
      "aria-label": `${product.name} images`,
      "data-gallery-product": product.slug,
      "data-framing": "overview",
      ref: galleryRef(),
    },
    el(
      "div",
      { class: "sy-gallery-stage" },
      el(
        "button",
        { type: "button", class: "sy-plate", "data-plate": "", "aria-label": `Enlarge ${product.name} image` },
        el("img", { src: product.image, alt: product.name, fetchpriority: "high", draggable: "false" }),
      ),
      el(
        "div",
        { class: "sy-gallery-controls" },
        el("button", { type: "button", "aria-label": "Previous view", "data-gallery-step": -1 }, "←"),
        el("span", { "data-gallery-status": "", "aria-live": "polite", "aria-atomic": "true" }, `1 / ${views.length}`),
        el("button", { type: "button", "aria-label": "Next view", "data-gallery-step": 1 }, "→"),
      ),
    ),
    el(
      "div",
      { class: "sy-gallery-views", "aria-label": "Product views" },
      ...views.map((view, i) =>
        el(
          "button",
          {
            type: "button",
            "data-view": view.framing,
            "data-image": view.image,
            "aria-pressed": String(i === 0),
            "aria-label": `${product.name} · ${view.label}`,
          },
          el("span", { class: "sy-angle-thumbnail" }, el("img", { src: view.image, alt: "", loading: "lazy" })),
          el("span", {}, view.label),
        ),
      ),
    ),
    el(
      "dialog",
      { class: "sy-lightbox", "aria-label": `Enlarged image of ${product.name}` },
      el("button", { type: "button", autofocus: true, class: "sy-round-close", "aria-label": "Close image" }, "×"),
      el("img", { src: product.image, alt: product.name, loading: "lazy" }),
    ),
  )
}

const buyingRef = Page.ref<HTMLFormElement>()(
  Effect.fnUntraced(function* (form, tools) {
    const bag = yield* BagDrawer
    mountMutation(form, tools)
    for (const button of form.querySelectorAll<HTMLButtonElement>("button[type=submit]")) {
      tools.submitState(button, (state) => {
        if (state._tag === "Succeeded") tools.run(bag.show)
      })
    }
  }),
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
        ref: giftMessageRef(),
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

export function productCarousel(catalog: Catalog, slug: string | undefined, ui: UI) {
  const { el } = ui
  const products = catalog.products
  if (!products.length) return ui.fragment()
  const index = Math.max(
    0,
    products.findIndex((product) => product.slug === slug),
  )
  const route = (item: Catalog["products"][number]) => {
    const path = "/products/" + encodeURIComponent(item.slug)
    return item.slug === "digital-gift-card" ? path + "?" + new URLSearchParams({ Value: "$" + item.price }) : path
  }
  const previous = products[(index + products.length - 1) % products.length]!
  const next = products[(index + 1) % products.length]!
  return el(
    "nav",
    {
      class: "sy-product-carousel",
      "data-product-carousel": "",
      "aria-label": "All products",
      ref: mountCarouselRef(),
    },
    el(
      "a",
      {
        class: "sy-carousel-step",
        href: route(previous),
        "data-router-history": "replace",
        "data-previous-product-link": "",
        "aria-label": "Previous product: " + previous.name,
      },
      "←",
    ),
    el(
      "ul",
      { class: "sy-carousel-track" },
      ...products.map((product) =>
        el(
          "li",
          { key: product.slug },
          el(
            "a",
            {
              href: route(product),
              "data-router-history": "replace",
              "data-carousel-product": product.slug,
              "aria-current": product.slug === slug ? "page" : undefined,
              title: product.name,
              "aria-label": product.name,
            },
            el("img", {
              src: product.image,
              alt: "",
              draggable: false,
              decoding: "async",
              loading: "lazy",
              width: 60,
              height: 50,
            }),
          ),
        ),
      ),
    ),
    el(
      "a",
      {
        class: "sy-carousel-step",
        href: route(next),
        "data-router-history": "replace",
        "data-next-product-link": "",
        "aria-label": "Next product: " + next.name,
      },
      "→",
    ),
  )
}

export const productScenePage = Page.template(productScene, (page, ui) => {
  const { el } = ui
  // The product drawn under the scene, by its own route's params.
  const slug = Option.getOrUndefined(Option.map(Page.paramsOf(page.under, product), (params) => params.slug))
  return el(
    "section",
    { class: "sy-product-scene" },
    productBackdrop(page.data, ui, slug),
    el("a", { class: "sy-product-dismiss", href: "/", tabindex: -1, "aria-hidden": "true", ref: closesProduct() }),
    // The sheet scrolls on its own: another product starts it at its top, a variant leaves it where it is.
    el("div", { class: "sy-product-outlet", "data-router-outlet": "", "data-router-scroll": "product" }),
    productCarousel(page.data, slug, ui),
  )
})

export const productPage = Page.template(product, (page, ui) => productView(page.data, page.url, ui))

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
      el(
        "a",
        { href: "/", "data-close-product": "", "aria-label": `Close ${product.name}`, ref: closesProduct() },
        "← Back to catalog",
      ),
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
        gallery(el, product),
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
          el("input", { type: "hidden", name: "quantity", value: 1 }),
          el(
            "button",
            {
              class: "sy-primary",
              type: "submit",
              value: "add",
              disabled: !available,
              "data-unavailable": String(!available),
            },
            el("span", {}, available ? "Add to bag" : "Sold out"),
            el("span", {}, amount),
          ),
          el("span", { role: "status", "data-form-status": "" }),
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
