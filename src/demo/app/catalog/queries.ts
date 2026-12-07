import { Effect, Schema } from "effect"
import { Query } from "../../../router"
import { ProjectApi } from "../api"
import { CatalogUnavailable, ProjectCard } from "../projects/domain"

/** The catalog, searched: one entry per search. Every list, whatever it was searched
 * for, answers to "projects", so a renamed project makes them all old. */
export const CatalogList = Query.define("demo/CatalogList", {
  args: { q: Schema.String },
  success: Schema.Array(ProjectCard),
  error: CatalogUnavailable,
  staleTime: "10 seconds",
  tags: () => ["projects"],
  fetch: ({ q }) => Effect.flatMap(ProjectApi, (api) => api.list(q)),
})
