import { WebRouter } from "@adeptus/core/web"
import { catalogView } from "./catalog.view"
import { detailView } from "./detail.view"
import { liveView } from "./live.view"
import { MarketRouter } from "./routes"
import { errorView, loadingView, notFoundView } from "./ui"

export const app = WebRouter.define({
  router: MarketRouter,
  pages: {
    "market-index": { views: { ready: loadingView } },
    "market-canonical": { views: { ready: loadingView } },
    "market-catalog": { views: { ready: catalogView } },
    "market-detail": { views: { ready: detailView } },
    "market-live": { views: { ready: liveView } },
  },
  screens: { error: errorView, loading: loadingView, notFound: notFoundView },
})
