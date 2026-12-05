import { Effect, Schema } from "effect"
import { Motion, Route } from "../router"
import type { RoutesOf } from "../router"
import { Project, ProjectApi, ProjectId } from "./api"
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

const projectParams = Schema.Struct({ id: ProjectId })
const findProject = ({ params }: { readonly params: { readonly id: ProjectId } }) =>
  Effect.flatMap(ProjectApi, (api) => api.find(params.id))

/** The project's page under its layout: what "Detalles" shows. */
export const project = Route.define("/projects/:id", {
  id: "project",
  params: projectParams,

  // The thing, not the address: the layout and the edit page show the same project
  // under the same key, so they share one value and one load.
  key: ({ params }) => `project:${params.id}`,

  // The router infers Effect<Project, ProjectFailure, ProjectApi>.
  load: findProject,

  // What the page's forms send. <form method="post"> with <button name="intent"
  // value="favorite">: the router runs this instead of navigating.
  actions: ({ action }) => ({
    favorite: action({
      // Shown at once; taken back if the server refuses.
      optimistic: ({ data }) => ({ ...data, favorite: !data.favorite }),
      run: ({ params }) => Effect.flatMap(ProjectApi, (api) => api.toggleFavorite(params.id)),
    }),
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

/** The edit page under the same layout, sharing the project by key. */
export const projectEdit = Route.define("/projects/:id/editar", {
  id: "project-edit",
  params: projectParams,
  key: ({ params }) => `project:${params.id}`,
  load: findProject,
  persist: { data: Project },
  onLoadError: (error) => error.presentation,
  staleTime: "20 seconds",
  actions: ({ action }) => ({
    rename: action({
      // The form's fields, decoded: a title that is empty never reaches the server.
      input: Schema.Struct({ title: Schema.Trimmed.check(Schema.isNonEmpty()) }),
      optimistic: ({ data, input }) => ({ ...data, title: input.title }),
      run: ({ input, params }) => Effect.flatMap(ProjectApi, (api) => api.rename(params.id, input.title)),
      // The title is in every list of projects too: those load again before they show.
      invalidates: () => ["projects"],
    }),
  }),
  view: projectEditView,
  errorView: projectErrorView,
  loadingView: projectLoadingView,
  enter: Motion.slideIn({ from: "end" }),
  exit: Motion.slideOut({ to: "end" }),
})

/**
 * The project's layout: its head and its tabs, drawn once and kept while the pages
 * under it change. Its data is the project under the same key, loaded alongside the
 * page (one load for both), and a change to it (the title, on the edit page) reaches
 * the head in place.
 */
export const projectLayout = Route.define("/projects/:id", {
  id: "project-layout",
  params: projectParams,
  key: ({ params }) => `project:${params.id}`,
  load: findProject,
  onLoadError: (error) => error.presentation,
  staleTime: "20 seconds",
  view: projectLayoutView,
  errorView: projectErrorView,
  children: [project, projectEdit],
})

export const catalog = Route.define("/", {
  id: "catalog",
  load: ({ url }) => Effect.flatMap(ProjectApi, (api) => api.list(url.searchParams.get("q") ?? "")),
  // Every list, whatever it was searched for, answers to "projects".
  tags: () => ["projects"],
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

export const routes = [catalog, projectLayout, activity] as const
/** Every route, the layout's children included: what the router's screens are typed by. */
export type AppRoute = RoutesOf<(typeof routes)[number]>
