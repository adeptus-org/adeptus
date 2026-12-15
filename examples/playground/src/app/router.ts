import { Route, Router } from "@adeptus/core"
import { activity } from "./activity/routes"
import { catalog } from "./catalog/routes"
import { inbox } from "./inbox/routes"
import { project, projectEdit, projectLayout, projectOwner } from "./projects/routes"

/**
 * The demo's router: the map of its URLs, the layout around each page and the page
 * each branch opens with. Whoever only navigates (the playground's panel) asks for
 * it, typed by these routes, without the pages; a link to any of its routes is
 * `AppRouter.tree.href(route, params)`, or `props.href` in a view. Paths at the top
 * are absolute; under the project's layout, relative to it. A path whose params are
 * not its route's does not compile, and two pages that claim the same URLs are
 * refused here.
 */
export class AppRouter extends Router.Service<AppRouter>()(
  "demo/AppRouter",
  Route.tree([
    { path: "/", route: catalog },
    {
      path: "/projects/:id",
      layout: projectLayout,
      index: project,
      children: [
        { path: "edit", route: projectEdit },
        { path: "owner", route: projectOwner },
      ],
    },
    { path: "/activity", route: activity },
    { path: "/inbox", route: inbox },
  ]),
) {}
