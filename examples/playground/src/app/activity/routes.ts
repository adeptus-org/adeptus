import { Effect } from "effect"
import { Route } from "@adeptus/core"
import { ProjectApi } from "../api"

export const activity = Route.define({
  id: "activity",
  // A real fetch: the browser's HTTP cache answers it when it can, and the
  // response's Cache-Control says how long the router holds it fresh.
  load: {
    freshness: "http",
    run: ({ cache, respond }) => Effect.flatMap(ProjectApi, (api) => api.activity({ cache, respond })),
  },
  commit: "immediate",
})
