import { Motion, Views } from "../router/web"
import { project } from "./routes"
import type { AppRoute } from "./routes"
import {
  activityLoadingView,
  activityView,
  catalogView,
  projectEditView,
  projectErrorView,
  projectLayoutView,
  projectLoadingView,
  projectView,
} from "./views"

/** How each route of the demo is drawn in the document, and how it comes and goes.
 * The routes say what each address loads; this says what it looks like. */
export const views = Views.make<AppRoute>({
  catalog: {
    view: (props) => catalogView(props, (id) => project.href({ id })),
    enter: Motion.fadeIn(),
    exit: Motion.fadeOut({ duration: 160 }),
  },
  "project-layout": {
    view: projectLayoutView,
    errorView: projectErrorView,
  },
  project: {
    view: projectView,
    errorView: projectErrorView,
    // Entered by its address with nothing kept in the entry: the skeleton. With
    // something kept (F5, Back into a fresh document), that is drawn instead.
    loadingView: projectLoadingView,
    enter: Motion.slideIn({ from: "end" }),
    exit: Motion.slideOut({ to: "end" }),
  },
  "project-edit": {
    view: projectEditView,
    errorView: projectErrorView,
    loadingView: projectLoadingView,
    enter: Motion.slideIn({ from: "end" }),
    exit: Motion.slideOut({ to: "end" }),
  },
  activity: {
    view: activityView,
    loadingView: activityLoadingView,
    enter: Motion.slideIn({ from: "bottom", distance: "1rem" }),
    exit: Motion.fadeOut({ duration: 160 }),
  },
})
