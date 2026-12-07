import { Effect, Schema } from "effect"
import { Route } from "../../../router"
import { ProjectApi } from "../services/project-api"

/** The catalog's query, typed: `/?q=atlas`. Its link is `catalog.href({ search: { q } })`,
 * and `catalog.href()` without it, since `q` is optional. */
const catalogSearch = Schema.Struct({ q: Schema.optional(Schema.String) })

export const catalog = Route.define("/", {
  id: "catalog",
  search: catalogSearch,
  load: ({ search }) => Effect.flatMap(ProjectApi, (api) => api.list(search.q ?? "")),
  // Every list, whatever it was searched for, answers to "projects".
  tags: () => ["projects"],
  staleTime: "10 seconds",
})
