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

/** How each route of the demo is drawn in the document, by its state, and how it
 * comes and goes. The routes say what each address loads; this says what it looks like. */
export const views = Views.make<AppRoute>({
  catalog: {
    view: { ready: (props) => catalogView(props, (id) => project.href({ id })) },
    enter: Motion.fadeIn(),
    exit: Motion.fadeOut({ duration: 160 }),
  },
  "project-layout": {
    // A route with children: its `ready` holds the outlet they are drawn in.
    view: { ready: projectLayoutView, error: projectErrorView },
  },
  project: {
    view: {
      ready: projectView,
      error: projectErrorView,
      // Entered by its address with nothing kept in the entry: the skeleton. With
      // something kept (F5, Back into a fresh document), that is drawn instead.
      loading: projectLoadingView,
    },
    enter: Motion.slideIn({ from: "end" }),
    exit: Motion.slideOut({ to: "end" }),
  },
  "project-edit": {
    view: { ready: projectEditView, error: projectErrorView, loading: projectLoadingView },
    enter: Motion.slideIn({ from: "end" }),
    exit: Motion.slideOut({ to: "end" }),
  },
  activity: {
    view: { ready: activityView, loading: activityLoadingView },
    enter: Motion.slideIn({ from: "bottom", distance: "1rem" }),
    exit: Motion.fadeOut({ duration: 160 }),
  },
})
