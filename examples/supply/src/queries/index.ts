import { Option, Schema } from "effect"
import { Query, Route } from "@adeptus/core"
import { request, SupplyError, type Transport } from "../api/client"
import { Cart, Catalog, Product } from "../domain/data"
import { filterCatalog } from "../domain/filter"

export const catalogQuery: Query.Defined<
  "supply/catalog",
  { readonly query: string },
  Catalog,
  SupplyError,
  Transport
> = Query.define("supply/catalog", {
  args: { query: Schema.String },
  staleTime: "30 seconds",
  success: Catalog,
  error: SupplyError,
  // Client-only instant projection for filtered facets when the full catalog is already cached.
  // Never runs during SSR; background confirmation replaces it (or transitions to Failed on 404).
  placeholder: ({ args, peek }) => {
    if (args.query === "") return Option.none()
    return Option.flatMap(peek(catalogQuery, { query: "" }), (all) =>
      Option.liftThrowable(() => filterCatalog(all, new URLSearchParams(args.query)))(),
    )
  },
  fetch: ({ query }, ctx) => request("/api/catalog?" + query, Catalog, {}, ctx),
})

export const productQuery = Query.define("supply/product", {
  args: { slug: Schema.String },
  whenStale: "wait",
  success: Product,
  error: SupplyError,
  fetch: ({ slug }, ctx) => request("/api/products/" + encodeURIComponent(slug), Product, {}, ctx),
})

export const bagQuery = Query.define("supply/bag", {
  success: Cart,
  error: SupplyError,
  staleTime: "30 seconds",
  fetch: (_, ctx) => request("/api/cart", Cart, {}, ctx),
})

export function catalogAt(facet?: [string, string]) {
  return Route.query(catalogQuery, { query: new URLSearchParams(facet ? [facet] : []).toString() })
}
