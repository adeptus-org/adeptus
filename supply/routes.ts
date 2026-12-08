import { Context, Effect, Schema } from "effect"
import { Query, Route, Router } from "../src/router"
import { Cart, Catalog, Product, type Profile } from "./data"
import { FilterError, filterCatalog } from "./filter"

/** Public inventory reads can go straight to the API. The browser uses its own origin for the bag. */
export class Transport extends Context.Service<Transport, {
  readonly origin: string
  readonly bagOrigin?: string
  readonly publicProfile?: () => Profile
  readonly cookie?: string
  readonly documentRequest?: boolean
}>()("supply/Transport") {}

export class SupplyError extends Schema.TaggedError<SupplyError>()("SupplyError", {
  status: Schema.Int,
  message: Schema.String,
}) {}

const request = Effect.fn("Supply.request")(function*<A>(
  path: string, schema: Schema.Codec<A, unknown>, init: RequestInit, query?: Query.Fetch,
) {
  const transport = yield* Transport
  const value = yield* Effect.tryPromise({
    try: async (signal) => {
      const headers = new Headers(init.headers)
      const bag = path === "/api/cart"
      const url = new URL(path, bag ? transport.bagOrigin ?? transport.origin : transport.origin)
      const publicProfile = !bag && transport.publicProfile?.()
      if (publicProfile && publicProfile !== "real") url.searchParams.set("network", publicProfile)
      if (transport.cookie && (bag || !transport.publicProfile)) headers.set("cookie", transport.cookie)
      const response = await fetch(url, {
        ...init, headers, ...(query && query.cache !== "default" && { cache: query.cache }),
        credentials: transport.publicProfile && !bag ? "omit" : "same-origin",
        redirect: "manual",
        signal: query ? AbortSignal.any([signal, query.signal]) : signal,
      })
      const body = await response.json()
      if (!response.ok) throw new SupplyError({ status: response.status, message: String(body.error ?? response.statusText) })
      query?.respond(response)
      return body
    },
    catch: error => error instanceof SupplyError ? error : new SupplyError({ status: 503, message: "The shop could not reach the inventory service." }),
  })
  return yield* Schema.decodeUnknownEffect(schema)(value).pipe(
    Effect.mapError(() => new SupplyError({ status: 502, message: "The inventory service returned an unreadable response." })),
  )
})

const optional = Schema.optional(Schema.String)
const priceBound = Schema.optional(Schema.String.check(Schema.isPattern(/^\d{1,12}(?:\.\d{1,4})?$/)))
const filters = Schema.Struct({ "filter.v.price.gte": priceBound, "filter.v.price.lte": priceBound })
const slug = Schema.Struct({ slug: Schema.String })
const catalogQuery = Query.define("supply/catalog", {
  args: { query: Schema.String }, staleTime: "30 seconds", success: Catalog, error: SupplyError,
  fetch: ({ query }, ctx) => request("/api/catalog?" + query, Catalog, {}, ctx),
})
// The initial document already read the authoritative inventory. On a client navigation
// the same resource confirms the preview over HTTP and updates the rendered inventory.
const facetConfirmation = Query.define("supply/confirm-facet", {
  args: { query: Schema.String }, staleTime: 0, whenStale: "wait", success: Catalog, error: SupplyError,
  fetch: ({ query }, ctx) => Effect.gen(function*() {
    if (!(yield* Transport).documentRequest) return yield* request("/api/catalog?" + query, Catalog, {}, ctx)
    const all = yield* catalogQuery.get({ query: "" }).pipe(Effect.catchTag("InvalidQueryArgs", Effect.die))
    return yield* Effect.try({ try: () => filterCatalog(all, new URLSearchParams(query)),
      catch: error => new SupplyError({ status: error instanceof FilterError ? error.status : 500,
        message: error instanceof Error ? error.message : "Could not filter the catalog." }) })
  }),
})
const readProduct = ({ slug }: { slug: string }, ctx: Query.Fetch) =>
  request("/api/products/" + encodeURIComponent(slug), Product, {}, ctx)
const productQuery = Query.define("supply/product", {
  args: { slug: Schema.String }, staleTime: "30 seconds", success: Product, error: SupplyError, fetch: readProduct,
})
// A direct document needs the HTTP status and a usable form in its first HTML.
// A client navigation has a canvas and a thumbnail already and can commit at once.
const documentProduct = Query.define("supply/document-product", {
  args: { slug: Schema.String }, staleTime: "30 seconds", success: Schema.NullOr(Product), error: SupplyError,
  fetch: (args, ctx) => Effect.flatMap(Transport, transport =>
    transport.documentRequest ? readProduct(args, ctx) : Effect.succeed(null)),
})
const bagQuery = Query.define("supply/bag", {
  success: Cart, error: SupplyError, staleTime: "30 seconds", tags: () => ["bag"],
  fetch: (_, ctx) => request("/api/cart", Cart, {}, ctx),
})

const line = Schema.Struct({ slug: Schema.String, variantId: Schema.String, quantity: Schema.NumberFromString,
  lineId: optional, recipientName: optional, recipientEmail: optional, giftMessage: optional, sendOn: optional })
function changeBag(method: "POST" | "PATCH", input: typeof line.Type) {
  return request("/api/cart", Cart, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(input) })
}
export const shell = Route.define({
  id: "shop", load: () => Route.query(bagQuery, {}),
  actions: ({ action }) => ({
    add: action({ input: line, run: ({ input }) => changeBag("POST", input), invalidates: () => ["bag"] }),
    update: action({ input: line, run: ({ input }) => changeBag("PATCH", input), invalidates: () => ["bag"] }),
  }),
})

function catalogAt(facet?: [string, string]) {
  return Route.query(catalogQuery, { query: new URLSearchParams(facet ? [facet] : []).toString() })
}
function facetArgs(key: "collection" | "category", slug: string) {
  return { query: new URLSearchParams([[key, slug]]).toString() }
}
export const home = Route.define({ id: "home", search: filters, load: () => catalogAt() })
export const collection = Route.define({ id: "collection", params: slug, search: filters,
  load: () => catalogAt(),
  resources: ({ params }) => ({ confirmed: Route.query(facetConfirmation, facetArgs("collection", params.slug)) }) })
export const category = Route.define({ id: "category", params: slug, search: filters,
  load: () => catalogAt(),
  resources: ({ params }) => ({ confirmed: Route.query(facetConfirmation, facetArgs("category", params.slug)) }) })
export const stickers = Route.define({ id: "stickers", load: () => catalogAt() })
export const productScene = Route.define({ id: "product-scene", load: () => catalogAt() })
const detailOf = (slug: string) => Route.query(productQuery, { slug })
function productResources({ data, params }: { data: Product | null; params: { slug: string } }): Readonly<Record<string, ReturnType<typeof detailOf>>> {
  return data ? {} : { detail: detailOf(params.slug) }
}
export const product = Route.define({ id: "product", params: slug,
  guards: [Route.guard(({ url }) => {
    if (url.pathname !== "/products/digital-gift-card" || url.searchParams.has("Value") || url.searchParams.has("variant")) return Effect.succeed(Context.empty())
    const canonical = new URL(url)
    canonical.searchParams.set("Value", "$15")
    return Route.redirect(canonical.pathname + canonical.search + canonical.hash)
  })],
  search: Schema.Struct({ Size: optional, Color: optional, Finish: optional, Value: optional, variant: optional }),
  load: ({ params }) => Route.query(documentProduct, params),
  resources: productResources,
})
export const checkout = Route.define({ id: "checkout", load: () => Route.query(bagQuery, {}) })
export const bag = Route.define({ id: "bag", load: () => Route.query(bagQuery, {}) })
export const search = Route.define({ id: "search", search: Schema.Struct({ q: optional }),
  load: ({ search }) => catalogAt(search.q ? ["q", search.q] : undefined) })
const info = <const Id extends string>(id: Id) => Route.define({ id, load: () => catalogAt() })
export const about = info("about")
export const faq = info("faq")
export const terms = info("terms-of-service")

export class SupplyRouter extends Router.Service<SupplyRouter>()("supply/Router", Route.tree([
  { path: "/", layout: shell, index: home, children: [
    { path: "collections/:slug", route: collection }, { path: "categories/:slug", route: category },
    { path: "stickers", route: stickers }, { path: "products", layout: productScene, children: [{ path: ":slug", route: product }] },
    { path: "checkout", route: checkout }, { path: "search", route: search }, { path: "cart", route: bag },
    { path: "about", route: about }, { path: "faq", route: faq }, { path: "terms-of-service", route: terms },
  ] },
])) {}
