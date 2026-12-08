import { Motion, Page, WebRouter } from "../src/router/web"
import type { ErrorViewProps, ViewTools } from "../src/router/web"
import { catalogView, productBackdrop, stickerView } from "./catalog-view"
import { cartView, checkoutView, infoView, productCarousel, productView } from "./detail-view"
import { about, bag, category, checkout, collection, faq, home, product, productScene, shell, stickers, SupplyRouter, terms } from "./routes"
import type { SupplyError } from "./routes"
import { searchView } from "./search"
import { filterCatalog } from "./filter"
import type { Catalog } from "./data"

const openNetwork = () => document.querySelector<HTMLDialogElement>("#network-panel")?.showModal()
const brand = (el: Page.TemplateUI["el"]) => el("a", { class: "sy-brand", href: "/", "aria-label": "Switchyard Supply home" },
  el("span", { class: "sy-mark", "aria-hidden": "true" }, "S"), el("span", {}, "Switchyard", el("b", {}, "Supply")))

const shellView = Page.template(shell, (page, { el }) => el("div", { class: "shop-shell" },
  el("header", { class: "sy-header" }, brand(el),
    el("nav", { class: "sy-nav", "aria-label": "Store" },
      el("a", { href: "/search" }, "Search"),
      el("button", { type: "button", class: "theme-button", "aria-label": "Toggle dark theme", on: { click: () => {
        const root = document.documentElement
        root.dataset.theme = root.dataset.theme === "dark" ? "light" : "dark"
        localStorage.setItem("supply-theme", root.dataset.theme)
      } } }, "◐"),
      el("details", { class: "shop-menu", ref(node, tools, signal) {
        const menu = node as HTMLDetailsElement
        tools.onPage(() => { menu.open = false })
        node.ownerDocument.addEventListener("pointerdown", e => { if (!node.contains(e.target as Node)) menu.open = false }, { signal })
        node.addEventListener("keydown", e => { if (e.key === "Escape") { menu.open = false; menu.querySelector("summary")?.focus() } }, { signal })
      } }, el("summary", {}, "Menu"), el("div", { class: "shop-menu-list" },
        el("a", { href: "/products/digital-gift-card" }, "Gift cards"),
        el("a", { href: "/about" }, "About"), el("a", { href: "/faq" }, "FAQs"),
        el("a", { href: "/terms-of-service" }, "Terms of service"),
        el("button", { type: "button", on: { click: () => document.querySelector<HTMLDialogElement>("#signup-panel")?.showModal() } }, "Mailing list"),
        el("button", { type: "button", on: { click: openNetwork } }, "Network lab"))),
      el("a", { class: "bag-toggle", href: "/cart", "aria-haspopup": "dialog", on: { click: event => {
        const click = event as MouseEvent
        if (click.metaKey || click.ctrlKey || click.shiftKey || click.altKey || click.button) return
        event.preventDefault()
        document.querySelector<HTMLDialogElement>("#bag-drawer")?.showModal()
      } } }, "Bag ", el("b", { "data-bag-count": "" }, page.data.quantity)))),
  el("dialog", { id: "bag-drawer", "aria-label": "Shopping bag", ref(node, tools, signal) {
    const dialog = node as HTMLDialogElement
    let href = ""
    tools.onPage(page => { if (href && page.href !== href && dialog.open) dialog.close(); href = page.href })
    dialog.addEventListener("click", event => {
      const target = event.target as Element
      if (target === dialog || target.closest("[data-close-bag], a[href]")) dialog.close()
    }, { signal })
  } }, el("div", { class: "bag-panel" }, cartView(page.data, el, { overlay: true }))),
  el("main", { id: "store-page", "data-router-outlet": "" })))

/** Reflect decoded search state even on an in-place update of the existing page. */
function currentUrl(url: URL, search: Readonly<Record<string, string | undefined>>) {
  const current = new URL(url)
  current.search = ""
  for (const [name, value] of Object.entries(search)) if (value !== undefined) current.searchParams.set(name, value)
  return current
}
// Price is URL state over the inventory already on screen; changing it needs no network read.
function priced(data: Catalog, url: URL, el: Page.TemplateUI["el"]) {
  const price = new URLSearchParams()
  const [section, encoded] = url.pathname.split("/").slice(1)
  if (section === "collections" || section === "categories") {
    const name = decodeURIComponent(encoded)
    const collection = section === "collections"
    if (!(collection ? data.collections : data.categories).some(facet => facet.slug === name)) {
      return el("section", { class: "route-notice" }, el("h1", {}, collection ? "Collection not found" : "Category not found"), el("a", { href: "/" }, "Back to the store"))
    }
    price.set(collection ? "collection" : "category", name)
  }
  for (const [bound, name] of [["gte", "min"], ["lte", "max"]]) {
    const value = url.searchParams.get("filter.v.price." + bound)
    if (value) price.set(name, value)
  }
  return catalogView(price.size ? filterCatalog(data, price) : data, url, el)
}
const catalogs = <R extends typeof collection | typeof category>(route: R) =>
  Page.template(route, (page, { el, read }) => {
    const url = currentUrl(page.url, page.search)
    const inventory = read(page.resources.confirmed)
    return el("div", { class: "catalog-route", "data-inventory": inventory._tag },
      priced(inventory._tag === "Ready" ? inventory.value : page.data, url, el),
      inventory._tag === "Failed" && el("p", { class: "catalog-stale", role: "status" },
        "Showing saved catalog data. Inventory could not be refreshed."))
  })
const info = <R extends typeof about | typeof faq | typeof terms>(route: R) =>
  Page.template(route, (page, { el }) => el("div", { class: "sheet-scene" },
    el("div", { inert: true, "aria-hidden": "true", class: "sheet-backdrop" }, catalogView(page.data, new URL("/", page.url), el)),
    infoView(route.id, el)))
const surfaceMotion = { enter: Motion.fadeIn({ duration: 300 }), exit: Motion.fadeOut({ duration: 260 }) }
const sheetMotion = { enter: Motion.slideIn({ from: "bottom", distance: "18px", duration: 300 }), exit: Motion.fadeOut({ duration: 180 }) }

const loading = Page.screen<ViewTools>((_, { el }) => el("div", { class: "route-notice", role: "status" }, "Loading…"))
function mountProductScene(scene: HTMLElement, tools: ViewTools, signal: AbortSignal) {
  const window = tools.document.defaultView!
  const history = window.navigation
  const dismiss = scene.querySelector<HTMLAnchorElement>(".sy-product-dismiss")!
  function catalogEntry() {
    const current = history?.currentEntry
    const prior = current && history.entries().find(entry => entry.index === current.index - 1)
    if (!prior?.url) return
    const url = new URL(prior.url)
    if (url.origin === window.location.origin && /^\/(?:$|(?:collections|categories)\/|(?:stickers|search)$)/.test(url.pathname)) return url
  }
  function updateReturnLink() {
    dismiss.href = catalogEntry()?.href ?? "/"
    const close = scene.querySelector<HTMLAnchorElement>("[data-close-product]")
    if (close) close.href = dismiss.href
  }
  updateReturnLink()
  history?.addEventListener("currententrychange", updateReturnLink, { signal })
  scene.addEventListener("click", event => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
    if (!(event.target as Element).closest(".sy-product-dismiss, [data-close-product]")) return
    event.preventDefault()
    if (catalogEntry()) window.history.back()
    else tools.navigate("/", { history: "replace" })
  }, { signal })
}
const productSceneView = Page.template(productScene, (page, { el }) => {
  const slug = page.url.pathname.split("/")[2]
  return el("section", { class: "sy-product-scene", ref: mountProductScene },
    productBackdrop(page.data, el, slug),
    el("a", { class: "sy-product-dismiss", href: "/", tabindex: -1, "aria-hidden": "true" }),
    el("div", { class: "sy-product-outlet", "data-router-outlet": "" }),
    productCarousel(page.data, slug, el))
})

// During a rail navigation the outgoing article remains visible until the new HTTP
// read settles. It is inert once its URL no longer owns the form. The canvas and
// carousel belong to the parent layout and remain live throughout.
function drawPending(pending: HTMLElement, tools: ViewTools) {
  const previous = tools.document.querySelector<HTMLElement>(".sy-product-outlet .sy-product")
  if (previous && !pending.contains(previous)) {
    pending.querySelector("[data-previous-product]")!.append(previous)
    pending.classList.add("has-previous")
    return
  }
  const tile = Array.from(tools.document.querySelectorAll<HTMLAnchorElement>(".sy-product-backdrop .sy-sheet:not(.sy-mirror) a[data-product]"))
    .find(link => link.pathname === tools.url.pathname)
  const source = tile?.querySelector<HTMLImageElement>("img")
  if (source) {
    const image = tools.document.createElement("img")
    image.alt = ""
    image.src = source.currentSrc || source.src
    pending.querySelector(".pending-art")!.append(image)
  }
}
const productDetail = Page.template(product, (page, { el, stream }) => {
  const url = currentUrl(page.url, page.search)
  if (page.data) return productView(page.data, url, el)
  return el("div", { class: "sy-product-detail" }, stream(page.resources.detail, {
    loading: () => el("div", { class: "product-pending", ref: drawPending },
      el("div", { "data-previous-product": "", inert: true }),
      el("div", { class: "pending-art" }),
      el("p", { role: "status", "aria-label": "Loading product" }, "Loading product…")),
    ready: detail => productView(detail, url, el),
    error: problem => el("section", { class: "route-notice", role: "alert" },
      el("h1", { tabindex: -1, "data-router-focus": "" }, "Couldn’t open this product"),
      el("p", {}, problem.message),
      el("button", { type: "button", ref(node, tools, signal) {
        node.addEventListener("click", () => tools.navigate(url.href, { history: "replace" }), { signal })
      } }, "Try again"),
      el("button", { type: "button", on: { click: openNetwork } }, "Network lab"),
      el("a", { href: "/" }, "Back to the store")),
  }))
})

const error = Page.screen<ErrorViewProps<SupplyError>>((page, { el }) =>
  el("section", { class: "route-notice", role: "alert" },
    el("h1", { tabindex: -1, "data-router-focus": "" }, "Couldn’t open this page"),
    el("p", {}, page.error._tag === "LoadFailed" ? page.error.error.message : page.error.message),
    page.retry && el("button", { type: "button", on: { click: page.retry } }, "Try again"),
    el("button", { type: "button", on: { click: openNetwork } }, "Network lab"), el("a", { href: "/" }, "Back to the store")))
const notFound = Page.screen<ViewTools>((_, { el }) => el("section", { class: "route-notice" },
  el("h1", { tabindex: -1, "data-router-focus": "" }, "Page not found"), el("a", { href: "/" }, "Back to the store")))

export const app = WebRouter.define({
  router: SupplyRouter,
  pages: {
    shop: { views: { ready: shellView } },
    home: { views: { ready: Page.template(home, (page, { el }) => priced(page.data, currentUrl(page.url, page.search), el)) }, transitions: surfaceMotion },
    collection: { views: { ready: catalogs(collection) }, transitions: surfaceMotion },
    category: { views: { ready: catalogs(category) }, transitions: surfaceMotion },
    stickers: { views: { ready: Page.template(stickers, (page, { el }) => stickerView(page.data, page.url, el)) }, transitions: surfaceMotion },
    "product-scene": { views: { ready: productSceneView } },
    product: { views: { ready: productDetail } },
    search: { views: { ready: searchView }, transitions: sheetMotion },
    checkout: { views: { ready: Page.template(checkout, (page, { el }) => checkoutView(page.data, el)) }, transitions: sheetMotion },
    bag: { views: { ready: Page.template(bag, (page, { el }) => cartView(page.data, el)) }, transitions: sheetMotion },
    about: { views: { ready: info(about) }, transitions: sheetMotion },
    faq: { views: { ready: info(faq) }, transitions: sheetMotion },
    "terms-of-service": { views: { ready: info(terms) }, transitions: sheetMotion },
  },
  screens: { error, notFound, loading },
})
