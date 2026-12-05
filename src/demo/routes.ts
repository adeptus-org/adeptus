import { Effect, Schema } from "effect"
import { Motion, Route } from "../router"
import { Project, ProjectApi, ProjectId } from "./api"
import {
  activityLoadingView,
  activityView,
  catalogView,
  projectEditView,
  projectErrorView,
  projectLoadingView,
  projectView,
} from "./views"

const projectParams = Schema.Struct({ id: ProjectId })
const findProject = ({ params }: { readonly params: { readonly id: ProjectId } }) =>
  Effect.flatMap(ProjectApi, (api) => api.find(params.id))

export const project = Route.define("/projects/:id", {
  id: "project",
  params: projectParams,

  // The thing, not the address: the edit page below shows the same project under the
  // same key, so what changes there is what this page shows when Back returns to it.
  key: ({ params }) => `project:${params.id}`,

  // The router infers Effect<Project, ProjectFailure, ProjectApi>.
  load: ({ formData, params }) =>
    Effect.gen(function*() {
      const api = yield* ProjectApi
      // A POST form on the page reaches the loader as `formData`.
      if (formData?.get("intent") === "favorite") yield* api.toggleFavorite(params.id)
      return yield* api.find(params.id)
    }),

  // Not needed to draw the screen: each starts once it is committed and arrives
  // by itself. Kept in the cache, so Back finds them loaded.
  resources: ({ data }) => ({
    notes: Effect.flatMap(ProjectApi, (api) => api.notes(data.artwork)),
    members: Effect.flatMap(ProjectApi, (api) => api.members(data.artwork)),
  }),

  // This visit's state, in the history entry: which sections are open.
  visit: Schema.Struct({ open: Schema.Array(Schema.Literals(["notes", "members"])) }),

  // The data and both resources are kept in the history entry too: after F5 they
  // are drawn at once from there, and loaded again behind them.
  persist: {
    data: Project,
    resources: { notes: Schema.Array(Schema.String), members: Schema.Array(Schema.String) },
  },

  commit: "when-ready",
  // Typed: `error` is a ProjectFailure.
  onLoadError: (error) => error.presentation,
  staleTime: "20 seconds",

  view: projectView,
  errorView: projectErrorView,
  // Entered by its address with nothing kept in the entry: the skeleton. With
  // something kept (F5, Back into a fresh document), that is drawn instead.
  loadingView: projectLoadingView,

  enter: Motion.slideIn({ from: "end" }),
  exit: Motion.slideOut({ to: "end" }),
})

/** A child of the project page, sharing its data by key. */
export const projectEdit = Route.define("/projects/:id/editar", {
  id: "project-edit",
  params: projectParams,
  key: ({ params }) => `project:${params.id}`,
  load: findProject,
  persist: { data: Project },
  staleTime: "20 seconds",
  view: projectEditView,
  errorView: projectErrorView,
  loadingView: projectLoadingView,
  enter: Motion.slideIn({ from: "end" }),
  exit: Motion.slideOut({ to: "end" }),
})

export const catalog = Route.define("/", {
  id: "catalog",
  load: ({ url }) => Effect.flatMap(ProjectApi, (api) => api.list(url.searchParams.get("q") ?? "")),
  staleTime: "10 seconds",
  view: (props) => catalogView(props, (id) => project.href({ id })),
  enter: Motion.fadeIn(),
  exit: Motion.fadeOut({ duration: 160 }),
})

export const activity = Route.define("/activity", {
  id: "activity",
  // A real fetch: the browser's HTTP cache answers it when it can, and the
  // response's Cache-Control says how long the router holds it fresh.
  load: ({ cache, respond }) => Effect.flatMap(ProjectApi, (api) => api.activity({ cache, respond })),
  freshness: "http",
  commit: "immediate",
  view: activityView,
  loadingView: activityLoadingView,
  enter: Motion.slideIn({ from: "bottom", distance: "1rem" }),
  exit: Motion.fadeOut({ duration: 160 }),
})

export const routes = [catalog, project, projectEdit, activity] as const
export type AppRoute = (typeof routes)[number]
