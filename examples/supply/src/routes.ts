import { Context, Effect, Schema } from "effect"
import { Route, Router } from "@adeptus/core"
import { cartForm } from "./actions/cart"
import { bagQuery, catalogAt, productQuery } from "./queries"
import { BagDrawer, CatalogLayout, GalleryArtwork, Theme } from "./services"
import { FloorMemory } from "./services/floor-memory"

const optional = Schema.optional(Schema.String)
const priceBound = Schema.optional(Schema.String.check(Schema.isPattern(/^\d{1,12}(?:\.\d{1,4})?$/)))
const filters = Schema.Struct({ "filter.v.price.gte": priceBound, "filter.v.price.lte": priceBound })
const slug = Schema.Struct({ slug: Schema.String })

export const shell = Route.define({
  id: "shop",
  query: () => Route.query(bagQuery, {}),
  // What the shop's screens share besides its data: held by its level, for every page under it.
  provides: [BagDrawer.layer, Theme.layer, CatalogLayout.layer, FloorMemory.layer],
  actions: ({ action }) => ({
    add: action({ ...cartForm, invalidates: () => [bagQuery] }),
    update: action({ ...cartForm, invalidates: () => [bagQuery] }),
  }),
})

export const home = Route.define({ id: "home", search: filters, query: () => catalogAt() })
export const collection = Route.define({
  id: "collection",
  params: slug,
  search: filters,
  query: ({ params }) => catalogAt(["collection", params.slug]),
})
export const category = Route.define({
  id: "category",
  params: slug,
  search: filters,
  query: ({ params }) => catalogAt(["category", params.slug]),
})
export const stickers = Route.define({ id: "stickers", query: () => catalogAt() })
export const productScene = Route.define({
  id: "product-scene",
  query: () => catalogAt(),
  provides: [GalleryArtwork.layer],
})
export const product = Route.define({
  id: "product",
  params: slug,
  guards: [
    Route.guard(({ url }) => {
      if (
        url.pathname !== "/products/digital-gift-card" ||
        url.searchParams.has("Value") ||
        url.searchParams.has("variant")
      )
        return Effect.succeed(Context.empty())
      const canonical = new URL(url)
      canonical.searchParams.set("Value", "$15")
      return Route.redirect(canonical.pathname + canonical.search + canonical.hash)
    }),
  ],
  search: Schema.Struct({ Size: optional, Color: optional, Finish: optional, Value: optional, variant: optional }),
  commit: "when-ready",
  query: ({ params }) => Route.query(productQuery, params),
})
export const checkout = Route.define({ id: "checkout", query: () => Route.query(bagQuery, {}) })
export const bag = Route.define({ id: "bag", query: () => Route.query(bagQuery, {}) })
export const search = Route.define({
  id: "search",
  search: Schema.Struct({ q: optional }),
  query: ({ search }) => catalogAt(search.q ? ["q", search.q] : undefined),
})

const info = <const Id extends string>(id: Id) => Route.define({ id, query: () => catalogAt() })
export const about = info("about")
export const faq = info("faq")
export const terms = info("terms-of-service")

export class SupplyRouter extends Router.Service<SupplyRouter>()(
  "supply/Router",
  Route.tree([
    {
      path: "/",
      layout: shell,
      index: home,
      children: [
        { path: "collections/:slug", route: collection },
        { path: "categories/:slug", route: category },
        { path: "stickers", route: stickers },
        { path: "products", layout: productScene, children: [{ path: ":slug", route: product }] },
        { path: "checkout", route: checkout },
        { path: "search", route: search },
        { path: "cart", route: bag },
        { path: "about", route: about },
        { path: "faq", route: faq },
        { path: "terms-of-service", route: terms },
      ],
    },
  ]),
) {}
