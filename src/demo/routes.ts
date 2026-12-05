import { Effect, Schema } from "effect"
import { Route } from "../router"
import { ProjectApi, ProjectId } from "./api"

export const catalog = Route.define("/", {
  id: "catalog",
  load: ({ url }) => Effect.flatMap(ProjectApi, (api) => api.list(url.searchParams.get("q") ?? "")),
  staleTime: "10 seconds",
  enter: "catalog-enter",
  exit: "catalog-exit",
})

export const project = Route.define("/projects/:id", {
  id: "project",
  params: Schema.Struct({ id: ProjectId }),
  load: ({ formData, params }) =>
    Effect.gen(function*() {
      const api = yield* ProjectApi
      // A POST form on the page reaches the loader as `formData`.
      if (formData?.get("intent") === "favorite") yield* api.toggleFavorite(params.id)
      return yield* api.find(params.id)
    }),
  // Typed: `error` is a ProjectFailure, no instanceof needed.
  onLoadError: (error) => error.presentation,
  staleTime: "20 seconds",
  enter: "project-enter",
  exit: "project-exit",
})

export const routes = [catalog, project] as const
export type AppRoute = (typeof routes)[number]
