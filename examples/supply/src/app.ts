import { Option } from "effect"
import { Motion, Page, WebRouter } from "effect-router/web"
import type { ErrorViewProps, ViewTools } from "effect-router/web"
import { CatalogFloor, PanelButton, shellView, StickerFloor } from "./components/shell"
import type { Catalog } from "./domain/data"
import { filterCatalog } from "./domain/filter"
import { about, bag, category, checkout, collection, faq, home, product, productScene, search, shell, stickers, SupplyRouter, terms } from "./routes"
import type { SupplyError } from "./routes"
import { Theme } from "./services"
import { productBackdrop } from "./views/catalog.view"
import { cartView, checkoutView, infoView, productCarousel, productView } from "./views/detail.view"
import { closesProduct } from "./views/product-return"
import { searchView } from "./views/search.view"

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
    const url = page.url
    const inventory = read(page.resources.confirmed)
    return el("div", { class: "catalog-route", "data-inventory": inventory._tag },
      priced(inventory._tag === "Ready" ? inventory.value : page.data, url, ui),
      ui.when(inventory._tag === "Failed", () => el("p", { class: "catalog-stale", role: "status" },
        "Showing saved catalog data. Inventory could not be refreshed.")))
  })
const info = <R extends typeof about | typeof faq | typeof terms>(route: R) =>
  Page.template(route, (page, ui) => ui.el("div", { class: "sheet-scene" },
    ui.el("div", { inert: true, "aria-hidden": "true", class: "sheet-backdrop" }, CatalogFloor(ui, { data: page.data, url: new URL("/", page.url) })),
    infoView(route.id, ui.el)))
const surfaceMotion = { enter: Motion.fadeIn({ duration: 300 }), exit: Motion.fadeOut({ duration: 260 }) }
const sheetMotion = { enter: Motion.slideIn({ from: "bottom", distance: "18px", duration: 300 }), exit: Motion.fadeOut({ duration: 180 }) }

const loading = Page.screen<ViewTools>((_, { el }) => el("div", { class: "route-notice", role: "status" }, "Loading…"))
const productSceneView = Page.template(productScene, (page, ui) => {
  const { el } = ui
  // The product drawn under the scene, by its own route's params.
  const slug = Option.getOrUndefined(Option.map(Page.paramsOf(page.under, product), params => params.slug))
  return el("section", { class: "sy-product-scene" },
    productBackdrop(page.data, ui, slug),
    el("a", { class: "sy-product-dismiss", href: "/", tabindex: -1, "aria-hidden": "true", ref: closesProduct() }),
    // The sheet scrolls on its own: another product starts it at its top, a variant leaves it where it is.
    el("div", { class: "sy-product-outlet", "data-router-outlet": "", "data-router-scroll": "product" }),
    productCarousel(page.data, slug, ui))
})

const productDetail = Page.template(product, (page, ui) =>
  productView(page.data, page.url, ui))

// Drawn when a route failed, in no level: its button is handed the app's own Panels.
const error = Page.screen<ErrorViewProps<SupplyError>>()((page, ui) => {
  const { el } = ui
  return el("section", { class: "route-notice", role: "alert" },
    el("h1", { tabindex: -1, "data-router-focus": "" }, "Couldn’t open this page"),
    el("p", {}, page.error._tag === "LoadFailed" ? page.error.error.message : page.error.message),
    ui.option(page.retry, (retry) => el("button", { type: "button", on: { click: retry } }, "Try again")),
    PanelButton(ui, { panel: "network", label: "Network lab" }), el("a", { href: "/" }, "Back to the store"))
})
const notFound = Page.screen<ViewTools>((_, { el }) => el("section", { class: "route-notice" },
  el("h1", { tabindex: -1, "data-router-focus": "" }, "Page not found"), el("a", { href: "/" }, "Back to the store")))

const pageTitle = (heading: string) => `${heading} · Switchyard Supply`
const catalogHead = <R extends typeof collection | typeof category>(route: R, kind: "collections" | "categories") =>
  Page.head(route, (page) => {
    const slug = (page.params as { readonly slug: string }).slug
    const facet = page.data[kind].find(f => f.slug === slug)
    return { title: pageTitle(facet?.name ?? (kind === "collections" ? "Collection not found" : "Category not found")) }
  })

export const app = WebRouter.define({
  router: SupplyRouter,
  pages: {
    shop: {
      views: { ready: shellView },
      head: Page.head(
        shell,
        { uses: { theme: Theme }, follows: ({ theme }) => ({ mode: theme.mode }) },
        (_page, _services, { mode }) => ({
          title: "Switchyard Supply",
          htmlAttributes: { "data-theme": mode },
        }),
      ),
    },
    home: {
      views: { ready: Page.template(home, (page, ui) => priced(page.data, page.url, ui)) },
      head: Page.head(home, () => ({ title: pageTitle("Supply floor") })),
      transitions: surfaceMotion,
    },
    collection: {
      views: { ready: catalogs(collection) },
      head: catalogHead(collection, "collections"),
      transitions: surfaceMotion,
    },
    category: {
      views: { ready: catalogs(category) },
      head: catalogHead(category, "categories"),
      transitions: surfaceMotion,
    },
    stickers: {
      views: { ready: Page.template(stickers, (page, ui) => StickerFloor(ui, { data: page.data, url: page.url })) },
      head: Page.head(stickers, () => ({ title: pageTitle("Stickers") })),
      transitions: surfaceMotion,
    },
    "product-scene": { views: { ready: productSceneView } },
    product: {
      views: { ready: productDetail },
      head: Page.head(product, (page) => ({ title: pageTitle(page.data.name) })),
    },
    search: {
      views: { ready: searchView },
      head: Page.head(search, () => ({ title: pageTitle("Search") })),
      transitions: sheetMotion,
    },
    checkout: {
      views: { ready: Page.template(checkout, (page, ui) => checkoutView(page.data, ui)) },
      head: Page.head(checkout, () => ({ title: pageTitle("Checkout") })),
      transitions: sheetMotion,
    },
    bag: {
      views: { ready: Page.template(bag, (page, ui) => cartView(page.data, ui)) },
      head: Page.head(bag, () => ({ title: pageTitle("Shopping bag") })),
      transitions: sheetMotion,
    },
    about: {
      views: { ready: info(about) },
      head: Page.head(about, () => ({ title: pageTitle("About") })),
      transitions: sheetMotion,
    },
    faq: {
      views: { ready: info(faq) },
      head: Page.head(faq, () => ({ title: pageTitle("FAQs") })),
      transitions: sheetMotion,
    },
    "terms-of-service": {
      views: { ready: info(terms) },
      head: Page.head(terms, () => ({ title: pageTitle("Terms of service") })),
      transitions: sheetMotion,
    },
  },
  screens: { error, notFound, loading },
})
