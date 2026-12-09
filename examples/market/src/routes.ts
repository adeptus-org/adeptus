import { Effect, Schema } from "effect"
import { Route, Router } from "effect-router"
import { MarketDetail, MarketId, MarketList, MarketTrades, StatsByMarket } from "./data"

const params = Schema.Struct({ id: MarketId })

export const catalog = Route.define({
  id: "market-catalog",
  search: Schema.Struct({ q: Schema.optional(Schema.String) }),
  // All filters use the same remote list. The projection is synchronous in the view.
  load: () => Route.query(MarketList, {}),
  persist: true,
  commit: "immediate",
})

const catalogRedirect = <const Id extends string>(id: Id) => Route.define({
  id,
  guards: [Route.guard(({ url }) => Route.redirect("/public-demo/" + url.search + url.hash))],
  load: () => Effect.void,
})

export const detail = Route.define({
  id: "market-detail",
  params,
  load: ({ params }) => Route.query(MarketDetail, params),
  resources: ({ data }) => ({ trades: Route.query(MarketTrades, { id: data.market.id }) }),
  persist: true,
  actions: ({ action }) => ({
    refresh: action({
      run: ({ params }) => Effect.gen(function*() {
        yield* StatsByMarket.invalidate(params)
        yield* StatsByMarket.get(params)
        return yield* MarketTrades.keyOfEffect(params)
      }),
      invalidates: ({ result: tradesKey }) => [tradesKey],
    }),
  }),
})

export const live = Route.define({
  id: "market-live",
  params,
  // A synchronous, client-only load. The socket belongs to the mounted view.
  load: ({ params }) => Effect.succeed(params.id),
  commit: "immediate",
})

/** The public demo's router: its markets, each at its address. */
export class MarketRouter extends Router.Service<MarketRouter>()("public-demo/MarketRouter", Route.tree([
  { path: "/", route: catalogRedirect("market-index") },
  { path: "/public-demo", route: catalogRedirect("market-canonical") },
  { path: "/public-demo/", route: catalog },
  { path: "/public-demo/item/:id", route: detail },
  { path: "/public-demo/live/:id", route: live },
])) {}
