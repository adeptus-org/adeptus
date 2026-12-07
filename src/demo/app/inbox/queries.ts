import { Effect, Schema } from "effect"
import { Query } from "../../../router"
import { ProjectApi } from "../api"

/** The inbox of whoever is signed in. Its arguments say nothing of who: the router
 * keeps each session's entries apart (Session), so Bob never reads Alice's. */
export const InboxOf = Query.define("demo/InboxOf", {
  success: Schema.Array(Schema.String),
  staleTime: "30 seconds",
  fetch: () => Effect.flatMap(ProjectApi, (api) => api.inbox()),
})
