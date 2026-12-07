import { Effect, Schema } from "effect"
import { Query } from "../../../router"
import { ProjectApi } from "../services/project-api"

/** The inbox of whoever is signed in. Its arguments say nothing of who: the router
 * keeps each session's entries apart (Session), so Bob never reads Alice's. */
export class InboxOf extends Query.Service<InboxOf>()("demo/InboxOf", {
  success: Schema.Array(Schema.String),
  staleTime: "30 seconds",
}) {
  static readonly layer = this.toLayer(Effect.map(ProjectApi, (api) => () => api.inbox()))
}
