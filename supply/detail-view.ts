import type { Page, ViewTools } from "../src/router/web"
import { selectCatalogArtwork } from "./catalog-view"
import type { Cart, Catalog, Product } from "./data"

type El = Page.TemplateUI["el"]

const price = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 })
const title = (slug: string) => slug.split("-").map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(" ")

function closeOnEscape(node: HTMLElement, _tools: ViewTools, signal: AbortSignal) {
  node.ownerDocument.addEventListener("keydown", event => {
    if (event.key !== "Escape" || event.defaultPrevented || node.ownerDocument.querySelector("dialog:modal")) return
    if ((event.target as Element | null)?.closest(".shop-menu")) return
    const close = node.closest(".sy-product-scene")?.querySelector<HTMLAnchorElement>(".sy-product-dismiss") ??
      node.querySelector<HTMLAnchorElement>("[data-close-sheet]")
    if (close) { event.preventDefault(); close.click() }
  }, { signal })
}

function mountProduct(node: HTMLElement, tools: ViewTools, signal: AbortSignal) {
  queueMicrotask(() => {
    const document = node.ownerDocument
    const current = new URL(document.URL)
    if (signal.aborted || !node.isConnected || current.pathname !== tools.url.pathname) return
    document.title = node.querySelector("h1")!.textContent + " · Switchyard Supply"
    // Only a different object starts a fresh sheet; variant and cart updates keep its reading position.
    const outlet = node.closest<HTMLElement>(".sy-product-outlet")
    if (outlet && outlet.dataset.displayedProduct !== node.dataset.product) {
      outlet.scrollTop = 0
      outlet.dataset.displayedProduct = node.dataset.product
    }
    if (node.dataset.defaultSize && !current.searchParams.has("Size") && !current.searchParams.has("variant")) {
      current.searchParams.set("Size", node.dataset.defaultSize)
      tools.navigate(current.href, { history: "replace" })
    }
  })
}

function useSceneDismissHref(node: HTMLElement, _tools: ViewTools, signal: AbortSignal) {
  queueMicrotask(() => {
    const href = node.closest(".sy-product-scene")?.querySelector(".sy-product-dismiss")?.getAttribute("href")
    if (!signal.aborted && href) node.setAttribute("href", href)
  })
}

function replaceVariant(node: HTMLElement, tools: ViewTools, signal: AbortSignal) {
  node.addEventListener("click", event => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
    event.preventDefault()
    tools.navigate((node as HTMLAnchorElement).href, { history: "replace" })
  }, { signal })
}

function productGroup(slug: string, collection: string, category: string) {
  return slug === "digital-gift-card" ? { type: "category" as const, value: category } : { type: "collection" as const, value: collection }
}

function mountCarousel(node: HTMLElement, tools: ViewTools, signal: AbortSignal) {
  closeOnEscape(node, tools, signal)
  const track = node.querySelector<HTMLElement>(".sy-carousel-track")!
  const links = [...track.querySelectorAll<HTMLAnchorElement>("[data-carousel-product]")]
  const previous = node.querySelector<HTMLAnchorElement>("[data-previous-product-link]")!
  const next = node.querySelector<HTMLAnchorElement>("[data-next-product-link]")!
  const window = node.ownerDocument.defaultView!
  let active: HTMLAnchorElement | undefined
  let group = links.filter(link => !link.parentElement!.hidden)
  function step(control: HTMLAnchorElement, index: number, label: string) {
    const link = group[(index + group.length) % group.length]!
    control.href = link.href
    control.setAttribute("aria-label", label + " " + link.title)
  }
  tools.onPage(page => {
    const path = new URL(page.href, node.ownerDocument.baseURI).pathname
    const selected = links.find(link => link.pathname === path)
    if (selected === active) return
    active?.removeAttribute("aria-current")
    const animate = !!active && !window.matchMedia("(prefers-reduced-motion: reduce)").matches
    active = selected
    if (!selected) return
    const { carouselProduct, collection, category } = selected.dataset
    const family = productGroup(carouselProduct!, collection!, category!)
    group = links.filter(link => link.dataset[family.type] === family.value)
    for (const link of links) {
      link.parentElement!.hidden = link.dataset[family.type] !== family.value
      if (link !== selected) link.removeAttribute("aria-current")
    }
    node.setAttribute("aria-label", "More from " + title(family.value))
    const index = group.indexOf(selected)
    selected.setAttribute("aria-current", "page")
    step(previous, index - 1, "Previous product:")
    step(next, index + 1, "Next product:")
    window.requestAnimationFrame(() => {
      if (signal.aborted || active !== selected) return
      const left = track.scrollLeft + selected.getBoundingClientRect().left - track.getBoundingClientRect().left -
        (track.clientWidth - selected.offsetWidth) / 2
      track.scrollTo({ left, behavior: animate ? "smooth" : "instant" })
    })
  })
  node.addEventListener("click", event => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
    const link = (event.target as Element).closest<HTMLAnchorElement>("a[href]")
    if (!link) return
    event.preventDefault()
    tools.navigate(link.href, { history: "replace" })
  }, { signal })
  track.addEventListener("keydown", event => {
    const index = group.indexOf(event.target as HTMLAnchorElement)
    if (index < 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    let target: number
    switch (event.key) {
      case "ArrowLeft": target = (index + group.length - 1) % group.length; break
      case "ArrowRight": target = (index + 1) % group.length; break
      case "Home": target = 0; break
      case "End": target = group.length - 1; break
      default: return
    }
    event.preventDefault()
    group[target]!.focus()
  }, { signal })
}

export function productCarousel(catalog: Catalog, slug: string | undefined, el: El) {
  const products = catalog.products
  if (!products.length) return null
  const selected = products.find(product => product.slug === slug) ?? products[0]!
  const family = productGroup(selected.slug, selected.collection, selected.category)
  const group = products.filter(product => product[family.type] === family.value)
  const index = group.indexOf(selected)
  const route = (item: Catalog["products"][number]) => "/products/" + encodeURIComponent(item.slug)
  const previous = group[(index + group.length - 1) % group.length]!
  const next = group[(index + 1) % group.length]!
  return el("nav", { class: "sy-product-carousel", "data-product-carousel": "", "aria-label": "More from " + title(family.value), ref: mountCarousel },
    el("a", { class: "sy-carousel-step", href: route(previous), "data-previous-product-link": "", "aria-label": "Previous product: " + previous.name }, "←"),
    el("ul", { class: "sy-carousel-track" }, ...products.map(product => el("li", { key: product.slug, hidden: product[family.type] !== family.value },
      el("a", { href: route(product), "data-carousel-product": product.slug, "aria-current": product.slug === slug ? "page" : undefined,
        "data-collection": product.collection, "data-category": product.category,
        title: product.name, "aria-label": product.name },
        el("img", { src: product.image, alt: "", draggable: false, decoding: "async", loading: "lazy", width: 60, height: 50 }))))),
    el("a", { class: "sy-carousel-step", href: route(next), "data-next-product-link": "", "aria-label": "Next product: " + next.name }, "→"))
}

function mountGallery(node: HTMLElement, _tools: ViewTools, signal: AbortSignal) {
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
    selectCatalogArtwork(node, node.dataset.galleryProduct!, view.dataset.image!, view.dataset.view === "detail")
    status.textContent = `${active + 1} / ${views.length}`
  }
  for (const [i, button] of views.entries()) button.addEventListener("click", () => select(i), { signal })
  for (const step of node.querySelectorAll<HTMLButtonElement>("[data-gallery-step]")) {
    step.addEventListener("click", () => select(active + Number(step.dataset.galleryStep)), { signal })
  }
  node.addEventListener("keydown", e => {
    if (dialog.open || !["ArrowLeft", "ArrowRight"].includes(e.key)) return
    e.preventDefault()
    select(active + (e.key === "ArrowRight" ? 1 : -1))
  }, { signal })
  let startX = 0
  let startY = 0
  let swiped = false
  plate.addEventListener("pointerdown", e => { startX = e.clientX; startY = e.clientY; swiped = false }, { signal })
  plate.addEventListener("pointerup", e => {
    const distance = e.clientX - startX
    swiped = Math.abs(distance) > 45 && Math.abs(distance) > Math.abs(e.clientY - startY)
    if (swiped) select(active + (distance < 0 ? 1 : -1))
  }, { signal })
  plate.addEventListener("click", () => { if (!swiped) dialog.showModal(); swiped = false }, { signal })
  dialog.querySelector("button")!.addEventListener("click", () => dialog.close(), { signal })
  dialog.addEventListener("click", e => { if (e.target === dialog) dialog.close() }, { signal })
  signal.addEventListener("abort", () => { if (dialog.open) dialog.close() }, { once: true })
}

function gallery(el: El, product: Product) {
  const views = product.images.map((image, index) => ({ image, label: index === 0 ? "Overview" : `Angle ${index + 1}`, framing: "overview" }))
  views.push({ image: product.image, label: "Detail", framing: "detail" })
  return el("section", { class: "sy-gallery", "aria-label": `${product.name} images`, "data-gallery-product": product.slug, "data-framing": "overview", ref: mountGallery },
    el("div", { class: "sy-gallery-stage" },
      el("button", { type: "button", class: "sy-plate", "data-plate": "", "aria-label": `Enlarge ${product.name} image` },
        el("img", { src: product.image, alt: product.name, fetchpriority: "high", draggable: "false" })),
      el("div", { class: "sy-gallery-controls" },
        el("button", { type: "button", "aria-label": "Previous view", "data-gallery-step": -1 }, "←"),
        el("span", { "data-gallery-status": "", "aria-live": "polite", "aria-atomic": "true" }, `1 / ${views.length}`),
        el("button", { type: "button", "aria-label": "Next view", "data-gallery-step": 1 }, "→"))),
    el("div", { class: "sy-gallery-views", "aria-label": "Product views" },
      ...views.map((view, i) => el("button", { type: "button", "data-view": view.framing, "data-image": view.image, "aria-pressed": String(i === 0), "aria-label": `${product.name} · ${view.label}` },
        el("span", { class: "sy-angle-thumbnail" }, el("img", { src: view.image, alt: "", loading: "lazy" })), el("span", {}, view.label)))),
    el("dialog", { class: "sy-lightbox", "aria-label": `Enlarged image of ${product.name}` },
      el("button", { type: "button", autofocus: true, class: "sy-round-close", "aria-label": "Close image" }, "×"),
      el("img", { src: product.image, alt: product.name, loading: "lazy" })))
}

function mountMutation(form: HTMLElement, tools: ViewTools) {
  const status = form.querySelector<HTMLElement>("[data-form-status]")!
  const buttons = [...form.querySelectorAll<HTMLButtonElement>("button[type=submit]")]
  // Lock this line for the duration of its own write. A failed write keeps the controls available to retry.
  let submitting: HTMLButtonElement | undefined
  for (const button of buttons) {
    tools.submitState(button, state => {
      if (state._tag === "Idle" && submitting !== button) return
      submitting = state._tag === "Pending" ? button : undefined
      for (const control of buttons) control.disabled = state._tag === "Pending" || control.dataset.unavailable === "true"
      status.textContent = state._tag === "Failed" ? state.message : state._tag === "Pending" ? "Updating bag…" : ""
    })
  }
}

function mutationFields(el: El, product: Product, variantId: string, intent: "add" | "update") {
  return [
    el("input", { type: "hidden", name: "intent", value: intent }),
    el("input", { type: "hidden", name: "slug", value: product.slug }),
    el("input", { type: "hidden", name: "variantId", value: variantId }),
  ]
}

function fold(el: El, text: string, body: Page.TemplateNode) {
  return el("details", { class: "sy-fold" }, el("summary", {}, text), el("div", { class: "sy-fold-content" }, body))
}

function giftFields(el: El) {
  const today = new Date()
  const deadline = new Date(today)
  deadline.setUTCDate(deadline.getUTCDate() + 90)
  return el("fieldset", { class: "sy-gift-fields" },
    el("legend", {}, "Gift recipient"),
    el("label", {}, "Recipient name", el("input", { type: "text", name: "recipientName", required: true, maxlength: 60, autocomplete: "off" })),
    el("label", {}, "Recipient email", el("input", { type: "email", name: "recipientEmail", required: true, autocomplete: "off" })),
    el("label", {}, "Gift message (optional)", el("textarea", { name: "giftMessage", rows: 3, maxlength: 200, "aria-describedby": "gift-remaining",
      ref(node, _tools, signal) {
        const input = node as HTMLTextAreaElement
        const count = node.ownerDocument.getElementById("gift-remaining")
        const update = () => { if (count) count.textContent = `${200 - input.value.length} characters remaining` }
        update()
        node.addEventListener("input", update, { signal })
      },
    })),
    el("small", { id: "gift-remaining" }, "200 characters remaining"),
    el("label", {}, "Send on (optional)", el("input", { type: "date", name: "sendOn", min: today.toISOString().slice(0, 10), max: deadline.toISOString().slice(0, 10), "aria-describedby": "gift-delivery" })),
    el("small", { id: "gift-delivery" }, "Choose a day in the next 90 days. Gift delivery is simulated."))
}

export function productView(product: Product, url: URL, el: El) {
  const option = product.optionName
  const variants = product.variants
  const choice = url.searchParams.get(option) ?? url.searchParams.get("variant")
  const selected = variants.find(v => v.id === choice || v.label === choice) ?? variants.find(v => v.stock > 0) ?? variants[0]
  const available = selected && selected.stock > 0
  const amount = price.format(selected?.price ?? product.price)
  const gift = option === "Value"
  const collectionHref = `/collections/${encodeURIComponent(product.collection)}`
  return el("article", { key: product.slug, class: "sy-product", "data-product": product.slug,
    "data-default-size": option === "Size" && variants.length > 1 ? selected?.label : undefined, ref: mountProduct },
    el("nav", { class: "sy-crumb", "aria-label": "Product navigation" },
      el("a", { href: "/", "data-close-product": "", "aria-label": `Close ${product.name}`, ref: useSceneDismissHref }, "← Back to catalog"),
      el("a", { href: collectionHref }, title(product.collection))),
    el("div", { class: "sy-product-grid" },
      el("section", { class: "sy-spec" },
        el("div", { class: "sy-product-title" },
          el("p", { class: "sy-category" }, title(product.category)),
          el("h1", { tabindex: -1, "data-router-focus": "" }, product.name),
          el("p", { class: "sy-price" }, amount)),
        gallery(el, product),
        el("p", { class: "sy-description" }, product.description),
        selected && el("fieldset", { class: "sy-variants" },
          el("legend", {}, option, el("span", {}, selected.label)),
          ...variants.map(v => el("a", {
            key: v.id, class: "sy-option", href: `${url.pathname}?${new URLSearchParams({ [option]: v.label })}`,
            "aria-current": v.id === selected.id ? "true" : undefined, "data-stock": v.stock > 0 ? "available" : "sold-out",
            "aria-label": v.stock > 0 ? v.label : `${v.label} — Sold out`, ref: replaceVariant,
          }, v.label))),
        el("form", { method: "post", class: "sy-buy", ref: mountMutation },
          ...mutationFields(el, product, selected?.id ?? "", "add"),
          gift && giftFields(el),
          el("input", { type: "hidden", name: "quantity", value: 1 }),
          el("button", { class: "sy-primary", type: "submit", value: "add", disabled: !available, "data-unavailable": String(!available) },
            el("span", {}, available ? "Add to bag" : "Sold out"), el("span", {}, amount)),
          el("span", { role: "status", "data-form-status": "" })),
        fold(el, "Object details", el("ul", {}, ...product.details.map(line => el("li", {}, line)))),
        fold(el, gift ? "Delivery" : "Shipping and returns", el("p", {}, gift ? "Gift cards in this store are simulated. Your message is kept with the gift in your bag. " : "Orders in this store are simulated. ", el("a", { href: "/faq" }, "Read the FAQs"), ".")),
        el("a", { class: "sy-collection-link", href: collectionHref }, `Explore ${title(product.collection)}`, el("span", { "aria-hidden": "true" }, "↗")))))
}

function cartLine(el: El, line: Cart["lines"][number]) {
  const { product, variantId, quantity, lineId, unitPrice, recipient } = line
  const variant = product.variants.find(v => v.id === variantId)
  const href = `/products/${encodeURIComponent(product.slug)}?${new URLSearchParams({ variant: variantId })}`
  const limit = quantity >= (variant?.stock ?? quantity)
  return el("li", { class: "sy-cart-line", key: lineId },
    el("a", { href, class: "sy-cart-thumb", "aria-label": product.name }, el("img", { src: product.image, alt: "", loading: "lazy" })),
    el("div", { class: "sy-cart-line-main" },
      el("div", { class: "sy-cart-line-title" }, el("a", { href }, product.name), el("span", {}, price.format(unitPrice * quantity))),
      el("p", {}, variant?.label ?? variantId),
      recipient && el("p", { class: "sy-recipient" }, `For ${recipient.name} · ${recipient.email}`, recipient.sendOn && ` · ${recipient.sendOn}`),
      el("form", { method: "post", class: "sy-cart-form", ref: mountMutation },
        ...mutationFields(el, product, variantId, "update"),
        el("input", { type: "hidden", name: "lineId", value: lineId }),
        el("div", { class: "sy-stepper" },
          el("button", { type: "submit", name: "quantity", value: quantity - 1, "aria-label": `Decrease quantity of ${product.name}` }, "−"),
          el("span", { "aria-label": `Quantity ${quantity}` }, quantity),
          el("button", { type: "submit", name: "quantity", value: quantity + 1, disabled: limit, "data-unavailable": String(limit), "aria-label": `Increase quantity of ${product.name}` }, "+")),
        el("button", { type: "submit", class: "sy-remove", name: "quantity", value: 0, "aria-label": `Remove ${product.name}` }, "Remove"),
        el("span", { role: "status", "data-form-status": "" }))))
}

export function cartView(cart: Cart, el: El, options: { overlay?: boolean } = {}) {
  const heading = options.overlay ? "h2" : "h1"
  return el("section", { class: options.overlay ? "sy-cart sy-cart-overlay" : "sy-cart sy-cart-page", "data-cart-view": "" },
    el("div", { class: "sy-cart-header" },
      el(heading, { tabindex: -1, "data-router-focus": options.overlay ? undefined : "" }, "Bag", el("sup", {}, cart.quantity)),
      options.overlay ? el("button", { class: "sy-round-close", type: "button", "data-close-bag": "", "aria-label": "Close bag" }, "×")
        : el("a", { href: "/", class: "sy-inline-link" }, "Continue browsing ↗")),
    cart.lines.length ? el("div", { class: "sy-cart-items" }, el("ul", {}, ...cart.lines.map(line => cartLine(el, line))),
      el("div", { class: "sy-cart-total" }, el("span", {}, "Subtotal"), el("strong", {}, price.format(cart.total))),
      el("p", { class: "sy-cart-note" }, "Demo store · All prices in USD."),
      el("a", { href: "/checkout", class: "sy-checkout-link" }, "Checkout", el("span", { "aria-hidden": "true" }, "→")))
      : el("div", { class: "sy-cart-empty" },
        el("div", { class: "sy-bag-art", "aria-hidden": "true" }, el("i", {}), el("b", {})),
        el("h3", {}, "Your bag is empty"),
        options.overlay ? el("button", { type: "button", class: "sy-inline-link", "data-close-bag": "" }, "Keep exploring ↗")
          : el("a", { href: "/", class: "sy-inline-link" }, "Explore the catalog ↗")))
}

export function checkoutView(cart: Cart, el: El) {
  return el("section", { class: "sy-cart sy-cart-page sy-checkout", "data-checkout": "" },
    el("div", { class: "sy-cart-header" }, el("h1", { tabindex: -1, "data-router-focus": "" }, "Checkout"),
      el("a", { href: "/cart", class: "sy-inline-link" }, "← Back to bag")),
    el("p", { class: "sy-checkout-intro" }, "Simulated checkout. You can review your bag here. No payment will be taken."),
    cart.quantity ? el("div", { class: "sy-cart-items" },
      el("h2", {}, "Order summary"),
      el("ul", {}, ...cart.lines.map(({ product, variantId, quantity, unitPrice, lineId, recipient }) => {
        const variant = product.variants.find(v => v.id === variantId)
        return el("li", { class: "sy-cart-line", key: lineId },
          el("div", { class: "sy-cart-thumb" }, el("img", { src: product.image, alt: "" })),
          el("div", { class: "sy-cart-line-main" },
            el("div", { class: "sy-cart-line-title" }, el("strong", {}, product.name), el("span", {}, price.format(unitPrice * quantity))),
            el("p", {}, `${variant?.label ?? variantId} · Qty ${quantity}`),
            recipient && el("p", {}, `For ${recipient.name} · ${recipient.email}`, recipient.sendOn && ` · ${recipient.sendOn}`)))
      })),
      el("div", { class: "sy-cart-total" }, el("span", {}, "Total"), el("strong", {}, price.format(cart.total))),
      el("p", { class: "sy-cart-note" }, "USD"))
      : el("div", { class: "sy-cart-empty" }, el("h2", {}, "Your bag is empty"), el("a", { href: "/", class: "sy-inline-link" }, "Explore the catalog ↗")))
}

const infoTitles: Readonly<Record<string, string>> = { about: "About", faq: "FAQs", "terms-of-service": "Terms of service" }

export function infoView(slug: string, el: El) {
  const id = slug.replace(/^\//, "")
  const heading = infoTitles[id] ?? "About"
  return el("section", { class: "sy-info", "aria-label": heading, ref: closeOnEscape }, el("a", { href: "/", class: "sy-info-dismiss", tabindex: -1, "aria-hidden": "true" }),
  el("dialog", { open: true, class: "sy-info-sheet", "aria-label": heading },
    el("header", {}, el("h1", { tabindex: -1, "data-router-focus": "" }, heading), el("a", { class: "sy-round-close", href: "/", "data-close-sheet": "", "aria-label": `Close ${heading}` }, "×")),
    id === "faq" ? el("div", { class: "sy-info-body" },
      fold(el, "How do I move around the catalog?", el("p", {}, "Drag the surface or use the arrow keys. For a list of products, switch to Rows.")),
      fold(el, "How do I pick a variant?", el("p", {}, "Open a product and choose an option. The address remembers your selection, so you can share the same view.")),
      fold(el, "How do I change my bag?", el("p", {}, "Open Bag to change a quantity or remove a product. Your bag belongs to this browser session.")),
      fold(el, "Will my order ship?", el("p", {}, "Switchyard is a demo shop. Bag updates run against its local catalog and no orders are fulfilled.")))
    : id === "terms-of-service" ? el("div", { class: "sy-info-body" },
      el("p", {}, "Switchyard Supply is a demonstration storefront. Its catalog, prices and stock are sample data."),
      el("h2", {}, "Your bag"), el("p", {}, "A session cookie links this browser to a demo bag. You can change or remove items any time."),
      el("h2", {}, "Orders"), el("p", {}, "Browsing this catalog and adding items to a bag does not create a purchase or collect a payment."))
    : el("div", { class: "sy-info-body" },
      el("p", { class: "sy-about-intro" }, "Tools for the workbench and the way home."),
      el("p", {}, "Switchyard Supply is a small catalog of portable objects, studio equipment and everyday wear. Explore the surface by hand, or open the index to find a particular piece."),
      el("a", { class: "sy-inline-link", href: "/" }, "Explore the catalog ↗")),
    el("nav", { class: "sy-info-links", "aria-label": "Store information" }, ...Object.entries(infoTitles).filter(([key]) => key !== id).map(([key, name]) => el("a", { href: `/${key}` }, name)))))
}
