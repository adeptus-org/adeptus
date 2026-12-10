import { Option } from "effect"
import { Motion, Page, WebRouter } from "effect-router/web"
import type { ErrorViewProps, ViewTools } from "effect-router/web"
import { catalogView, productBackdrop, stickerView } from "./catalog-view"
import { cartView, checkoutView, infoView, productCarousel, productView } from "./detail-view"
import { about, bag, category, checkout, collection, faq, home, product, productScene, shell, stickers, SupplyRouter, terms } from "./routes"
import type { SupplyError } from "./routes"
import { searchView } from "./search"
import { filterCatalog } from "./filter"
import type { Catalog, Product } from "./data"
import { nothing, when } from "./optional"
import { BagDrawer, CatalogLayout, Panels, Theme } from "./services"
import type { Panel } from "./services"
import { FloorMemory } from "./floor-memory"
import type { Cart } from "./data"

const brand = (el: Page.TemplateUI["el"]) => el("a", { class: "sy-brand", href: "/", "aria-label": "Switchyard Supply home" },
  el("span", { class: "sy-mark", "aria-hidden": "true" }, "S"), el("span", {}, "Switchyard", el("b", {}, "Supply")))

/** The header's theme button. The theme is the level's; the document's own attribute follows it. */
// It follows the theme too: the button says whether the dark theme is on.
const ThemeButton = Page.component({ uses: { theme: Theme }, follows: ({ theme }) => ({ mode: theme.mode }) },
  (_props: {}, { theme }, { el }, { mode }) =>
    el("button", { type: "button", class: "theme-button", "aria-label": "Toggle dark theme", "aria-pressed": String(mode === "dark"),
      on: { click: () => theme.toggle },
      ref: (button, tools) => tools.follow(theme.mode, now => { button.ownerDocument.documentElement.dataset.theme = now }) }, "◐"))

/** A button that opens one of the document's panels: in the menu, and on the error screen. */
const PanelButton = Page.component({ uses: { panels: Panels } }, (props: { readonly panel: Panel; readonly label: string }, { panels }, { el }) =>
  el("button", { type: "button", on: { click: () => panels.open(props.panel) } }, props.label))

/** The header's link to the bag: a plain click opens it over the page instead. */
const BagToggle = Page.component({ uses: { bag: BagDrawer } }, (props: { readonly quantity: number }, { bag }, { el }) =>
  el("a", { class: "bag-toggle", href: "/cart", "aria-haspopup": "dialog", on: { click: event => {
    const click = event as MouseEvent
    if (click.metaKey || click.ctrlKey || click.shiftKey || click.altKey || click.button) return
    event.preventDefault()
    return bag.show
  } } }, "Bag ", el("b", { "data-bag-count": "" }, props.quantity)))

/** The bag over the page: open while the level says so, whoever said it. */
const BagDialog = Page.component({ uses: { bag: BagDrawer } }, (props: { readonly cart: Cart }, { bag }, { el }) =>
  el("dialog", { id: "bag-drawer", "aria-label": "Shopping bag",
    on: {
      // However it closes (Escape, its own button), the level is told.
      close: () => bag.hide,
      click: event => {
        const target = event.target as Element
        if (target === event.currentTarget || target.closest("[data-close-bag], a[href]")) return bag.hide
      },
    },
    ref(node, tools) {
      const dialog = node as HTMLDialogElement
      tools.follow(bag.open, open => {
        if (open === dialog.open) return
        if (open) dialog.showModal()
        else dialog.close()
      })
      let href = ""
      tools.onPage(page => { if (href && page.href !== href) tools.run(bag.hide); href = page.href })
    } }, el("div", { class: "bag-panel" }, cartView(props.cart, el, { overlay: true }))))

const shellView = Page.template(shell, (page, ui) => {
  const { el } = ui
  return el("div", { class: "shop-shell" },
    el("header", { class: "sy-header" }, brand(el),
      el("nav", { class: "sy-nav", "aria-label": "Store" },
        el("a", { href: "/search" }, "Search"),
        ThemeButton(ui, {}),
        el("details", { class: "shop-menu", ref(node, tools, signal) {
          const menu = node as HTMLDetailsElement
          tools.onPage(() => { menu.open = false })
          node.ownerDocument.addEventListener("pointerdown", e => { if (!node.contains(e.target as Node)) menu.open = false }, { signal })
          node.addEventListener("keydown", e => { if (e.key === "Escape") { menu.open = false; menu.querySelector("summary")?.focus() } }, { signal })
        } }, el("summary", {}, "Menu"), el("div", { class: "shop-menu-list" },
          el("a", { href: "/products/digital-gift-card" }, "Gift cards"),
          el("a", { href: "/about" }, "About"), el("a", { href: "/faq" }, "FAQs"),
          el("a", { href: "/terms-of-service" }, "Terms of service"),
          PanelButton(ui, { panel: "signup", label: "Mailing list" }),
          PanelButton(ui, { panel: "network", label: "Network lab" }))),
        BagToggle(ui, { quantity: page.data.quantity }))),
    BagDialog(ui, { cart: page.data }),
    el("main", { id: "store-page", "data-router-outlet": "" }))
})

/** A catalog, laid out as the level says: every catalog on screen follows the same choice. */
const CatalogFloor = Page.component({ uses: { layout: CatalogLayout, memory: FloorMemory } },
  (props: { readonly data: Catalog; readonly url: URL }, { layout, memory }, ui) => catalogView(props.data, props.url, ui, layout, memory))
const StickerFloor = Page.component({ uses: { layout: CatalogLayout, memory: FloorMemory } },
  (props: { readonly data: Catalog; readonly url: URL }, { layout, memory }, ui) => stickerView(props.data, props.url, ui, layout, memory))
/** The floor behind a product: it starts from where the catalog left the object picked. */
const ProductBackdrop = Page.component({ uses: { memory: FloorMemory } },
  (props: { readonly data: Catalog; readonly slug: string | undefined }, { memory }, { el }) => productBackdrop(props.data, el, memory, props.slug))
/** A product's sheet: the form that adds it to the bag opens the bag once it has. */
const ProductSheet = Page.component({ uses: { bag: BagDrawer } },
  (props: { readonly product: Product; readonly url: URL }, { bag }, { el }) => productView(props.product, props.url, el, bag.show))

/** Reflect decoded search state even on an in-place update of the existing page. */
function currentUrl(url: URL, search: Readonly<Record<string, string | undefined>>) {
  const current = new URL(url)
  current.search = ""
  for (const [name, value] of Object.entries(search)) if (value !== undefined) current.searchParams.set(name, value)
  return current
}
// Price is URL state over the inventory already on screen; changing it needs no network read.
function priced(data: Catalog, url: URL, ui: Page.TemplateUI) {
  const { el } = ui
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
  return CatalogFloor(ui, { data: price.size ? filterCatalog(data, price) : data, url })
}
const catalogs = <R extends typeof collection | typeof category>(route: R) =>
  Page.template(route, (page, ui) => {
    const { el, read } = ui
    const url = currentUrl(page.url, page.search)
    const inventory = read(page.resources.confirmed)
    return el("div", { class: "catalog-route", "data-inventory": inventory._tag },
      priced(inventory._tag === "Ready" ? inventory.value : page.data, url, ui),
      when(inventory._tag === "Failed", () => el("p", { class: "catalog-stale", role: "status" },
        "Showing saved catalog data. Inventory could not be refreshed.")))
  })
const info = <R extends typeof about | typeof faq | typeof terms>(route: R) =>
  Page.template(route, (page, ui) => ui.el("div", { class: "sheet-scene" },
    ui.el("div", { inert: true, "aria-hidden": "true", class: "sheet-backdrop" }, CatalogFloor(ui, { data: page.data, url: new URL("/", page.url) })),
    infoView(route.id, ui.el)))
const surfaceMotion = { enter: Motion.fadeIn({ duration: 300 }), exit: Motion.fadeOut({ duration: 260 }) }
const sheetMotion = { enter: Motion.slideIn({ from: "bottom", distance: "18px", duration: 300 }), exit: Motion.fadeOut({ duration: 180 }) }

const loading = Page.screen<ViewTools>((_, { el }) => el("div", { class: "route-notice", role: "status" }, "Loading…"))
/** The catalog the reader came from, when the entry before this one is one: closing
 * the product goes back to it, with its camera and its scroll, and not to the home. */
const catalogPath = /^\/(?:$|(?:collections|categories)\/|(?:stickers|search)$)/
function mountProductScene(scene: HTMLElement, tools: ViewTools, signal: AbortSignal) {
  const dismiss = scene.querySelector<HTMLAnchorElement>(".sy-product-dismiss")!
  const catalogEntry = () => Option.filter(tools.urlAt(-1), url => catalogPath.test(url.pathname))
  // Told now and with each product drawn under the scene: the entry before it may be another.
  tools.onPage(() => {
    dismiss.href = Option.match(catalogEntry(), { onNone: () => "/", onSome: url => url.href })
    const close = scene.querySelector<HTMLAnchorElement>("[data-close-product]")
    if (close) close.href = dismiss.href
  })
  scene.addEventListener("click", event => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
    if (!(event.target as Element).closest(".sy-product-dismiss, [data-close-product]")) return
    event.preventDefault()
    Option.match(catalogEntry(), { onSome: () => tools.back(), onNone: () => tools.navigate("/", { history: "replace" }) })
  }, { signal })
}
const productSceneView = Page.template(productScene, (page, ui) => {
  const { el } = ui
  // The product drawn under the scene, by its own route's params.
  const slug = Option.getOrUndefined(Option.map(Page.paramsOf(page.under, product), params => params.slug))
  return el("section", { class: "sy-product-scene", ref: mountProductScene },
    ProductBackdrop(ui, { data: page.data, slug }),
    el("a", { class: "sy-product-dismiss", href: "/", tabindex: -1, "aria-hidden": "true" }),
    // The sheet scrolls on its own: another product starts it at its top, a variant leaves it where it is.
    el("div", { class: "sy-product-outlet", "data-router-outlet": "", "data-router-scroll": "product" }),
    productCarousel(page.data, slug, el))
})

const productDetail = Page.template(product, (page, ui) =>
  ProductSheet(ui, { product: page.data, url: currentUrl(page.url, page.search) }))

// Drawn when a route failed, in no level: its button is handed the app's own Panels.
const error = Page.screen<ErrorViewProps<SupplyError>>()((page, ui) => {
  const { el } = ui
  return el("section", { class: "route-notice", role: "alert" },
    el("h1", { tabindex: -1, "data-router-focus": "" }, "Couldn’t open this page"),
    el("p", {}, page.error._tag === "LoadFailed" ? page.error.error.message : page.error.message),
    Option.match(page.retry, { onNone: () => nothing, onSome: (retry) => el("button", { type: "button", on: { click: retry } }, "Try again") }),
    PanelButton(ui, { panel: "network", label: "Network lab" }), el("a", { href: "/" }, "Back to the store"))
})
const notFound = Page.screen<ViewTools>((_, { el }) => el("section", { class: "route-notice" },
  el("h1", { tabindex: -1, "data-router-focus": "" }, "Page not found"), el("a", { href: "/" }, "Back to the store")))

export const app = WebRouter.define({
  router: SupplyRouter,
  pages: {
    shop: { views: { ready: shellView } },
    home: { views: { ready: Page.template(home, (page, ui) => priced(page.data, currentUrl(page.url, page.search), ui)) }, transitions: surfaceMotion },
    collection: { views: { ready: catalogs(collection) }, transitions: surfaceMotion },
    category: { views: { ready: catalogs(category) }, transitions: surfaceMotion },
    stickers: { views: { ready: Page.template(stickers, (page, ui) => StickerFloor(ui, { data: page.data, url: page.url })) }, transitions: surfaceMotion },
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
