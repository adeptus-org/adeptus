import { Motion, Page, WebRouter } from "../src/router/web"
import type { ErrorViewProps, ViewTools } from "../src/router/web"
import { catalogView, stickerView } from "./catalog-view"
import { cartView, checkoutView, infoView, productView } from "./detail-view"
import { about, bag, category, checkout, collection, faq, home, product, shell, stickers, SupplyRouter, terms } from "./routes"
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
  Page.template(route, (page, { el, stream }) => {
    const url = currentUrl(page.url, page.search)
    return el("div", { class: "catalog-route" }, stream(page.resources.confirmed, {
      loading: () => priced(page.data, url, el),
      ready: data => priced(data, url, el),
      error: () => el("div", {}, priced(page.data, url, el),
        el("p", { class: "catalog-stale", role: "status" }, "Showing saved catalog data. Inventory could not be refreshed.")),
    }))
  })
const info = <R extends typeof about | typeof faq | typeof terms>(route: R) =>
  Page.template(route, (page, { el }) => el("div", { class: "sheet-scene" },
    el("div", { inert: true, "aria-hidden": "true", class: "sheet-backdrop" }, catalogView(page.data, new URL("/", page.url), el)),
    infoView(route.id, el)))
const surfaceMotion = { enter: Motion.fadeIn({ duration: 300 }), exit: Motion.fadeOut({ duration: 260 }) }
const sheetMotion = { enter: Motion.slideIn({ from: "bottom", distance: "18px", duration: 300 }), exit: Motion.fadeOut({ duration: 180 }) }

const loading = Page.screen<ViewTools>((_, { el }) => el("div", { class: "route-notice", role: "status" }, "Loading…"))
const productLoading = Page.screen<ViewTools>((page, { el }) => el("section", { class: "product-pending", role: "status", "aria-label": "Loading product" },
  el("div", { class: "pending-art", style: "view-transition-name: product-art", ref(node) {
    const picked = selectedArtwork
    if (!picked || picked.pathname !== page.url.pathname) return
    const img = node.ownerDocument.createElement("img")
    img.alt = ""
    img.src = picked.src
    node.append(img)
  } }), el("p", {}, "Loading product…")))
// The first animation can use the art already decoded in the clicked tile while the real PDP loads.
let selectedArtwork: { pathname: string; src: string } | undefined
export function rememberArtwork(anchor: HTMLAnchorElement) {
  const image = anchor.querySelector<HTMLImageElement>("img")
  selectedArtwork = image ? { pathname: anchor.pathname, src: image.currentSrc || image.src } : undefined
}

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
    product: { views: { ready: Page.template(product, (page, { el }) => productView(page.data, currentUrl(page.url, page.search), el)), loading: productLoading },
      transitions: { enter: Motion.fadeIn({ duration: 300 }), exit: Motion.fadeOut({ duration: 300 }) } },
    search: { views: { ready: searchView }, transitions: sheetMotion },
    checkout: { views: { ready: Page.template(checkout, (page, { el }) => checkoutView(page.data, el)) }, transitions: sheetMotion },
    bag: { views: { ready: Page.template(bag, (page, { el }) => cartView(page.data, el)) }, transitions: sheetMotion },
    about: { views: { ready: info(about) }, transitions: sheetMotion },
    faq: { views: { ready: info(faq) }, transitions: sheetMotion },
    "terms-of-service": { views: { ready: info(terms) }, transitions: sheetMotion },
  },
  screens: { error, notFound, loading },
})
