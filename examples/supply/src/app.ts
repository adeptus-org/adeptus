import { Motion, Page, WebRouter } from "@adeptus/core/web"
import { shellHead, shellView } from "./components/shell"
import {
  about,
  bag,
  category,
  checkout,
  collection,
  faq,
  home,
  product,
  search,
  stickers,
  SupplyRouter,
  terms,
} from "./routes"
import { cartPage } from "./views/cart.view"
import { catalogHead, catalogPage } from "./views/catalog.view"
import { checkoutPage } from "./views/checkout.view"
import { infoPage } from "./views/info.view"
import { productPage, productScenePage } from "./views/product.view"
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

export const app = WebRouter.define({
  router: SupplyRouter,
  pages: {
    shop: {
      views: { ready: shellView },
      head: shellHead,
    },
    home: {
      views: { ready: catalogPage(home) },
      head: Page.head(home, () => ({ title: pageTitle("Supply floor") })),
      transitions: surfaceMotion,
    },
    collection: {
      views: { ready: catalogPage(collection) },
      head: catalogHead(collection, "collections"),
      transitions: surfaceMotion,
    },
    category: {
      views: { ready: catalogPage(category) },
      head: catalogHead(category, "categories"),
      transitions: surfaceMotion,
    },
    stickers: {
      views: { ready: stickerPage },
      head: Page.head(stickers, () => ({ title: pageTitle("Stickers") })),
      transitions: surfaceMotion,
    },
    "product-scene": {
      views: { ready: productScenePage },
    },
    product: {
      views: { ready: productPage },
      head: Page.head(product, (page) => ({ title: pageTitle(page.data.name) })),
    },
    search: {
      views: { ready: searchView },
      head: Page.head(search, () => ({ title: pageTitle("Search") })),
      transitions: sheetMotion,
    },
    checkout: {
      views: { ready: checkoutPage },
      head: Page.head(checkout, () => ({ title: pageTitle("Checkout") })),
      transitions: sheetMotion,
    },
    bag: {
      views: { ready: cartPage },
      head: Page.head(bag, () => ({ title: pageTitle("Shopping bag") })),
      transitions: sheetMotion,
    },
    about: {
      views: { ready: infoPage(about) },
      head: Page.head(about, () => ({ title: pageTitle("About") })),
      transitions: sheetMotion,
    },
    faq: {
      views: { ready: infoPage(faq) },
      head: Page.head(faq, () => ({ title: pageTitle("FAQs") })),
      transitions: sheetMotion,
    },
    "terms-of-service": {
      views: { ready: infoPage(terms) },
      head: Page.head(terms, () => ({ title: pageTitle("Terms of service") })),
      transitions: sheetMotion,
    },
  },
  screens: {
    error: errorScreen,
    notFound: notFoundScreen,
    loading: loadingScreen,
  },
})
