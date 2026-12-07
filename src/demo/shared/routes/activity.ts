import { Effect } from "effect"
import { Route } from "../../../router"
import { ProjectApi } from "../services/project-api"

export const activity = Route.define("/activity", {
  id: "activity",
  // A real fetch: the browser's HTTP cache answers it when it can, and the
  // response's Cache-Control says how long the router holds it fresh.
  load: ({ cache, respond }) => Effect.flatMap(ProjectApi, (api) => api.activity({ cache, respond })),
  freshness: "http",
  commit: "immediate",
})
