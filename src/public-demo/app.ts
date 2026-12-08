import { WebRouter } from "../router/web"
import { catalogView } from "./catalog.view"
import { detailView } from "./detail.view"
import { liveView } from "./live.view"
import { catalog, catalogRedirect, detail, live } from "./routes"
import { errorView, loadingView, notFoundView } from "./ui"

export const app = WebRouter.define({
  routes: [
    { path: "/public-demo", route: catalogRedirect },
    { path: "/public-demo/", route: catalog },
    { path: "/public-demo/item/:id", route: detail },
    { path: "/public-demo/live/:id", route: live },
  ],
  pages: {
    "market-canonical": { views: { ready: loadingView } },
    "market-catalog": { views: { ready: catalogView } },
    "market-detail": { views: { ready: detailView } },
    "market-live": { views: { ready: liveView } },
  },
  screens: { error: errorView, loading: loadingView, notFound: notFoundView },
})
