import { WebRouter } from "@adeptus/core/web"
import { pages } from "./pages"
import { AppRouter } from "./router"
import { errorView, loadingView, notFoundView } from "./screens"

/**
 * The demo app: its router (`router.ts`), how each of its routes is drawn
 * (`pages.ts`), and its own screens. The client (`entry.client.ts`) and the server
 * (`entry.server.ts`) mount this same value.
 */
export const app = WebRouter.define({
  router: AppRouter,
  pages,
  screens: { notFound: notFoundView, error: errorView, loading: loadingView },
})
