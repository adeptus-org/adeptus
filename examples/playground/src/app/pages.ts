import { Motion, Page } from "@adeptus/core/web"
import { activityLoadingView } from "./activity/loading.view"
import { catalogView } from "./catalog/catalog.view"
import { inboxLoadingView, inboxView } from "./inbox/inbox.view"
import { projectView } from "./projects/detail.view"
import { projectErrorView } from "./projects/error.view"
import { projectLayoutView } from "./projects/layout.view"
import { projectLoadingView } from "./projects/loading.view"
import { projectOwnerView } from "./projects/owner.view"

/** How the pages under the project's layout come and go. */
const sideways = { enter: Motion.slideIn({ from: "end" }), exit: Motion.slideOut({ to: "end" }) }

/**
 * How each route of the demo is drawn, by its state, and how it comes and goes: one
 * page for each route of `app.ts`'s map, under its id, the layout's included. Each
 * view is typed by its route where it is written (`Page.template(route, ...)`); passed
 * to `WebRouter.define`, a page missing, one no route has, or a view of another
 * route does not compile.
 */
export const pages = {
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
    transitions: {
      enter: Motion.slideIn({ from: "bottom", distance: "1rem" }),
      exit: Motion.fadeOut({ duration: 160 }),
    },
  },
  // Committed at once: its skeleton, also while it is loaded again for another user.
  inbox: { views: { ready: inboxView, loading: inboxLoadingView } },
}
