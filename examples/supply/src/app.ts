import { Effect, Layer, Option, Schema } from "effect"
import { Route, type QueryContext } from "@adeptus/core"
import { App, Motion, Page } from "@adeptus/core/web"
import { cartForm } from "./actions/cart"
import { shellView } from "./components/shell"
import { bagQuery, catalogAt, productQuery } from "./queries"
import { BagDrawer, CatalogLayout, GalleryArtwork, Theme } from "./services"
import { FloorMemory } from "./services/floor-memory"
import { cartView } from "./views/cart.view"
import { catalogHead, catalogPage } from "./views/catalog.view"
import { checkoutView } from "./views/checkout.view"
import { infoPage } from "./views/info.view"
import { productSceneView, productView } from "./views/product.view"
import { errorScreen, loadingScreen, notFoundScreen } from "./views/screens"
import { searchView } from "./views/search.view"
import { pageTitle } from "./views/shared"
import { stickerPage } from "./views/stickers.view"

const surfaceMotion = {
  enter: Motion.fadeIn({ duration: 300 }),
  exit: Motion.fadeOut({ duration: 260 }),
}
const sheetMotion = {
  enter: Motion.slideIn({ from: "bottom", distance: "18px", duration: 300 }),
  exit: Motion.fadeOut({ duration: 180 }),
}

const optional = Schema.optional(Schema.String)
const priceBound = Schema.optional(Schema.String.check(Schema.isPattern(/^\d{1,12}(?:\.\d{1,4})?$/)))
const filters = { "filter.v.price.gte": priceBound, "filter.v.price.lte": priceBound }
const slug = { slug: Schema.String }

export const home = Page.define({
  path: "/",
  search: filters,
  query: () => catalogAt(),
  head: () => ({ title: pageTitle("Supply floor") }),
  transitions: surfaceMotion,
  view: catalogPage,
})
export const collection = Page.define({
  path: "/collections/:slug",
  params: slug,
  search: filters,
  query: ({ params }) => catalogAt(["collection", params.slug]),
  head: catalogHead("collections"),
  transitions: surfaceMotion,
  view: catalogPage,
})
export const category = Page.define({
  path: "/categories/:slug",
  params: slug,
  search: filters,
  query: ({ params }) => catalogAt(["category", params.slug]),
  head: catalogHead("categories"),
  transitions: surfaceMotion,
  view: catalogPage,
})
export const stickers = Page.define({
  path: "/stickers",
  query: () => catalogAt(),
  head: () => ({ title: pageTitle("Stickers") }),
  transitions: surfaceMotion,
  view: stickerPage,
})

export const product = Page.define({
  path: "/products/:slug",
  params: slug,
  search: { Size: optional, Color: optional, Finish: optional, Value: optional, variant: optional },
  // A gift card always says which amount it shows: one without one opens at $15.
  guard: ({ params, search, url }) => {
    if (params.slug !== "digital-gift-card" || search.Value !== undefined || search.variant !== undefined) {
      return Effect.void
    }
    const canonical = new URL(url)
    canonical.searchParams.set("Value", "$15")
    return Route.redirect(canonical.pathname + canonical.search + canonical.hash)
  },
  commit: "when-ready",
  query: ({ params }) => Route.query(productQuery, params),
  head: (page) => (page._tag === "Ready" ? { title: pageTitle(page.data.name) } : {}),
  view: (page, ui) => productView(page.data, page.url, ui),
})

/** The floor and carousel behind every product sheet. */
export const productScene = App.layout({
  path: "/products",
  query: () => catalogAt(),
  provides: GalleryArtwork.layer,
  view: (page, ui) =>
    productSceneView(
      page.data,
      Option.getOrUndefined(Option.map(Page.paramsOf(page.under, product), (params) => params.slug)),
      ui,
    ),
  pages: [product],
})

export const checkout = Page.define({
  path: "/checkout",
  query: () => Route.query(bagQuery, {}),
  head: () => ({ title: pageTitle("Checkout") }),
  transitions: sheetMotion,
  view: (page, ui) => checkoutView(page.data, ui),
})
export const bag = Page.define({
  path: "/cart",
  query: () => Route.query(bagQuery, {}),
  head: () => ({ title: pageTitle("Shopping bag") }),
  transitions: sheetMotion,
  view: (page, ui) => cartView(page.data, ui),
})
export const search = Page.define({
  path: "/search",
  search: { q: optional },
  query: ({ search }: QueryContext<{}, { readonly q?: string | undefined }>) =>
    catalogAt(search.q ? ["q", search.q] : undefined),
  head: () => ({ title: pageTitle("Search") }),
  transitions: sheetMotion,
  view: searchView,
})

const info = <const Path extends `/${string}`>(path: Path, title: string) =>
  Page.define({
    path,
    query: () => catalogAt(),
    head: () => ({ title: pageTitle(title) }),
    transitions: sheetMotion,
    view: infoPage(path.slice(1)),
  })
export const about = info("/about", "About")
export const faq = info("/faq", "FAQs")
export const terms = info("/terms-of-service", "Terms of service")

/** The shop: its bag, the cart writes every page can submit, and what its screens share. */
export const shop = App.layout({
  path: "/",
  query: () => Route.query(bagQuery, {}),
  // What the shop's screens share besides its data: held by its level, for every page under it.
  provides: Layer.mergeAll(BagDrawer.layer, Theme.layer, CatalogLayout.layer, FloorMemory.layer),
  actions: ({ action }) => ({
    add: action({ ...cartForm, invalidates: () => [bagQuery] }),
    update: action({ ...cartForm, invalidates: () => [bagQuery] }),
  }),
  // The document follows the theme: `index.html` puts the kept one on it for the first paint.
  head: {
    uses: { theme: Theme },
    follows: ({ theme }) => ({ mode: theme.mode }),
    compute: (_page, _services, { mode }) => ({
      title: "Switchyard Supply",
      htmlAttributes: { "data-theme": mode },
    }),
  },
  view: shellView,
  pages: [home, collection, category, stickers, productScene, checkout, search, bag, about, faq, terms],
})

export const app = App.define({
  pages: [shop],
  screens: { error: errorScreen, notFound: notFoundScreen, loading: loadingScreen },
})
