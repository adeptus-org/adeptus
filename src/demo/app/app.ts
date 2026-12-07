import { WebRouter } from "../../router/web"
import { activity } from "./activity/routes"
import { catalog } from "./catalog/routes"
import { inbox } from "./inbox/routes"
import { pages } from "./pages"
import { project, projectEdit, projectLayout, projectOwner } from "./projects/routes"
import { errorView, loadingView, notFoundView } from "./screens"

/**
 * The demo app: the map of its URLs, the layout around each page and the page each
 * branch opens with, how each is drawn (`pages.ts`), and its own screens. The client
 * (`entry.client.ts`) and the server (`entry.server.ts`) mount this same value; a
 * link to any of its routes is `app.href(route, params)`, or `props.href` in a view.
 * Paths at the top are absolute; under the project's layout, relative to it. A path
 * whose params are not its route's does not compile, and two pages that claim the
 * same URLs are refused here.
 */
export const app = WebRouter.define({
  routes: [
    { path: "/", route: catalog },
    {
      path: "/projects/:id",
      layout: projectLayout,
      index: project,
      children: [
        { path: "editar", route: projectEdit },
        { path: "responsable", route: projectOwner },
      ],
    },
    { path: "/activity", route: activity },
    { path: "/inbox", route: inbox },
  ],
  pages,
  screens: { notFound: notFoundView, error: errorView, loading: loadingView },
})
