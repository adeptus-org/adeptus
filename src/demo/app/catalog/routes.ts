import { Schema } from "effect"
import { Route } from "../../../router"
import { CatalogList } from "./queries"

/** The catalog's query, typed: `/?q=atlas`. Its link is `app.href(catalog, { search: { q } })`,
 * and `app.href(catalog)` without it, since `q` is optional. */
const catalogSearch = Schema.Struct({ q: Schema.optional(Schema.String) })

export const catalog = Route.define({
  id: "catalog",
  search: catalogSearch,
  // Its list is a query's entry: a server draws it and ships it, and the client adopts it.
  load: ({ search }) => Route.query(CatalogList, { q: search.q ?? "" }),
})
