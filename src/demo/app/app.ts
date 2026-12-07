import { Motion, Page, WebRouter } from "../../router/web"
import { activityLoadingView } from "./activity/loading.view"
import { activity } from "./activity/routes"
import { catalogView } from "./catalog/catalog.view"
import { catalog } from "./catalog/routes"
import { inboxLoadingView, inboxView } from "./inbox/inbox.view"
import { inbox } from "./inbox/routes"
import { projectView } from "./projects/detail.view"
import { projectErrorView } from "./projects/error.view"
import { projectLayoutView } from "./projects/layout.view"
import { projectLoadingView } from "./projects/loading.view"
import { projectOwnerView } from "./projects/owner.view"
import { projectLayout } from "./projects/routes"
import { errorView, loadingView, notFoundView } from "./screens"

/** How the pages under the project's layout come and go. */
const sideways = { enter: Motion.slideIn({ from: "end" }), exit: Motion.slideOut({ to: "end" }) }

/**
 * The demo app: its routes, how each is drawn, and its own screens. The client
 * (`entry.client.ts`) and the server (`entry.server.ts`) mount this same value. The
 * routes say what each address loads; the pages, what it looks like. Every route of
 * the tree has its page, under its id, the layout's children included: one left out,
 * or one no route has, does not compile.
 */
export const app = WebRouter.define({
  routes: [catalog, projectLayout, activity, inbox],
  pages: {
    catalog: {
      views: { ready: catalogView },
      transitions: { enter: Motion.fadeIn(), exit: Motion.fadeOut({ duration: 160 }) },
    },
    // A route with children: its `ready` holds the outlet they are drawn in.
    "project-layout": { views: { ready: projectLayoutView, error: projectErrorView } },
    project: {
      views: {
        ready: projectView,
        error: projectErrorView,
        // Entered by its address with nothing kept in the entry: the skeleton. With
        // something kept (F5, Back into a fresh document), that is drawn instead.
        loading: projectLoadingView,
      },
      transitions: sideways,
    },
    "project-edit": {
      views: {
        // Its code loads beside the project's data, the first time it is opened: the
        // URL waits for both. A module that does not load leaves the link with the
        // error and a retry, as a failed load would.
        ready: Page.lazy(() => import("./projects/edit.view").then((module) => module.projectEditView)),
        error: projectErrorView,
        loading: projectLoadingView,
      },
      transitions: sideways,
    },
    // Its data is a query built from two others: a server draws it and ships only its success.
    "project-owner": {
      views: { ready: projectOwnerView, error: projectErrorView, loading: projectLoadingView },
      transitions: sideways,
    },
    activity: {
      // Committed at once: the skeleton is drawn while the data and the module load.
      views: {
        ready: Page.lazy(() => import("./activity/activity.view").then((module) => module.activityView)),
        loading: activityLoadingView,
      },
      transitions: { enter: Motion.slideIn({ from: "bottom", distance: "1rem" }), exit: Motion.fadeOut({ duration: 160 }) },
    },
    // Committed at once: its skeleton, also while it is loaded again for another user.
    inbox: { views: { ready: inboxView, loading: inboxLoadingView } },
  },
  screens: { notFound: notFoundView, error: errorView, loading: loadingView },
})
