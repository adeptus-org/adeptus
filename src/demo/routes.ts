import { Effect, Schema } from "effect"
import { Motion, Route } from "../router"
import { ProjectApi, ProjectId } from "./api"
import { activityLoadingView, activityView, catalogView, projectErrorView, projectView } from "./views"

export const project = Route.define("/projects/:id", {
  id: "project",
  params: Schema.Struct({ id: ProjectId }),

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

  commit: "when-ready",
  // Typed: `error` is a ProjectFailure.
  onLoadError: (error) => error.presentation,
  staleTime: "20 seconds",

  view: projectView,
  errorView: projectErrorView,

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
  load: () => Effect.flatMap(ProjectApi, (api) => api.activity()),
  commit: "immediate",
  staleTime: "5 seconds",
  view: activityView,
  loadingView: activityLoadingView,
  enter: Motion.slideIn({ from: "bottom", distance: "1rem" }),
  exit: Motion.fadeOut({ duration: 160 }),
})

export const routes = [catalog, project, activity] as const
export type AppRoute = (typeof routes)[number]
