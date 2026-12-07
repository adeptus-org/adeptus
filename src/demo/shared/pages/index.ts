import { Motion, Page } from "../../../router/web"
import { projectLayoutView } from "../layouts/project.ui"
import { activity, catalog, inbox, project, projectEdit, projectLayout, projectOwner } from "../routes"
import { activityLoadingView } from "./activity/loading.ui"
import { catalogView } from "./catalog.ui"
import { inboxLoadingView, inboxView } from "./inbox.ui"
import { projectView } from "./project/detail.ui"
import { projectErrorView } from "./project/error.ui"
import { projectLoadingView } from "./project/loading.ui"
import { projectOwnerView } from "./project/owner.ui"

/** How each route of the demo is drawn in the document, by its state, and how it
 * comes and goes. The routes say what each address loads; the pages, what it looks
 * like. Every route of the tree has its page, the layout's children included: one
 * left out does not compile. */
export const pages = [
  Page.of(catalog, {
    views: { ready: (props) => catalogView(props, (id) => project.href({ id })) },
    transitions: { enter: Motion.fadeIn(), exit: Motion.fadeOut({ duration: 160 }) },
  }),
  // A route with children: its `ready` holds the outlet they are drawn in.
  Page.of(projectLayout, { views: { ready: projectLayoutView, error: projectErrorView } }),
  Page.of(project, {
    views: {
      ready: (props) =>
        projectView(props, (open) => project.href({ id: props.params.id }, { search: { open: open.length ? open : undefined } })),
      error: projectErrorView,
      // Entered by its address with nothing kept in the entry: the skeleton. With
      // something kept (F5, Back into a fresh document), that is drawn instead.
      loading: projectLoadingView,
    },
    transitions: { enter: Motion.slideIn({ from: "end" }), exit: Motion.slideOut({ to: "end" }) },
  }),
  Page.of(projectEdit, {
    views: {
      // Its code loads beside the project's data, the first time it is opened: the
      // URL waits for both. A module that does not load leaves the link with the
      // error and a retry, as a failed load would.
      ready: Page.lazy(() => import("./project/edit.ui").then((module) => module.projectEditView)),
      error: projectErrorView,
      loading: projectLoadingView,
    },
    transitions: { enter: Motion.slideIn({ from: "end" }), exit: Motion.slideOut({ to: "end" }) },
  }),
  // Its data is a query built from two others: a server draws it and ships only its success.
  Page.of(projectOwner, {
    views: { ready: projectOwnerView, error: projectErrorView, loading: projectLoadingView },
    transitions: { enter: Motion.slideIn({ from: "end" }), exit: Motion.slideOut({ to: "end" }) },
  }),
  Page.of(activity, {
    // Committed at once: the skeleton is drawn while the data and the module load.
    views: { ready: Page.lazy(() => import("./activity/ready.ui").then((module) => module.activityView)), loading: activityLoadingView },
    transitions: { enter: Motion.slideIn({ from: "bottom", distance: "1rem" }), exit: Motion.fadeOut({ duration: 160 }) },
  }),
  Page.of(inbox, {
    // Committed at once: its skeleton, also while it is loaded again for another user.
    views: { ready: inboxView, loading: inboxLoadingView },
  }),
]
