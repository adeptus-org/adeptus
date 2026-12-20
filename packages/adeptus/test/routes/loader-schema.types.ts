import { Effect, Schema, type Scope } from "effect"
import { expectTypeOf } from "vitest"
import {
  Query,
  Route,
  type DataOf,
  type ErrorOf,
  type LoadError,
  type ReadServicesOf,
  type ServicesOf,
} from "../../src"
import { App, Page } from "../../src/web"
import { Testing } from "../../src/testing"

class Trail extends Query.Service<Trail>()("test/Trail", {
  args: { name: Schema.String },
  success: Schema.Struct({ title: Schema.String }),
  error: Schema.Literals(["missing", "closed"]),
}) {}

const bound = Page.define({
  path: "/trails/:name",
  params: { name: Schema.String },
  query: ({ params }) => Route.query(Trail, params),
  view: ({ data }, ui) => ui.el("h1", {}, data.title),
})
expectTypeOf<DataOf<typeof bound>>().toEqualTypeOf<{ readonly title: string }>()
expectTypeOf<ErrorOf<typeof bound>>().toEqualTypeOf<"missing" | "closed">()
expectTypeOf<ReadServicesOf<typeof bound>>().toEqualTypeOf<Trail>()

const query = () => Route.query(Trail, { name: "Calima" })
const client = Route.define({ ssr: false, query })
const server = Route.define({ ssr: true, query })
expectTypeOf<ReadServicesOf<typeof client>>().toBeNever()
expectTypeOf<ServicesOf<typeof client>>().toEqualTypeOf<Trail>()
expectTypeOf<ReadServicesOf<typeof server>>().toEqualTypeOf<Trail>()

// The flag can be absent at runtime, so a query can still render on the server.
declare const maybeClient: { readonly ssr?: false }
const conditional = Route.define({ ...maybeClient, query })
expectTypeOf<ReadServicesOf<typeof conditional>>().toEqualTypeOf<Trail>()
const conditionalPage = Page.define({
  ...maybeClient,
  path: "/conditional",
  query,
  view: ({ data }, ui) => ui.el("h1", {}, data.title),
})
const pageServer = Testing.server(App.define({ pages: [conditionalPage] }))
expectTypeOf<Effect.Services<typeof pageServer>>().toEqualTypeOf<Trail | Scope.Scope>()
const layout = App.layout({
  ...maybeClient,
  path: "/trails",
  pages: [bound],
  view: (_, ui) => ui.outlet(),
})
const layoutServer = Testing.server(App.define({ pages: [layout] }))
expectTypeOf<Effect.Services<typeof layoutServer>>().toEqualTypeOf<Trail | Scope.Scope>()

// With explicit path/data parameters TypeScript fills later generics with their
// defaults. The server must still provide the parent query and any loader reads.
const child = Page.define<"/area/item", string>({
  path: "/area/item",
  ssr: true,
  load: { success: Schema.String, run: () => Effect.succeed("item") },
  view: (page, ui) => ui.el("p", {}, page.data),
})
const area = App.layout({ path: "/area", pages: [child], query, view: (_, ui) => ui.outlet() })
const areaServer = Testing.server(App.define({ pages: [area] }))
expectTypeOf<Effect.Services<typeof areaServer>>().toEqualTypeOf<Trail | Scope.Scope>()
const explicit = Route.define<string, undefined, undefined, undefined, never, Trail>({
  ssr: true,
  load: { success: Schema.String, run: () => Effect.as(Trail, "item") },
})
expectTypeOf<ReadServicesOf<typeof explicit>>().toEqualTypeOf<Trail>()
const implicit = Route.define({ load: () => Effect.as(Trail, "item") })
expectTypeOf<ReadServicesOf<typeof implicit>>().toBeNever()

const explicitClient = Route.define<string, undefined, undefined, undefined, never, Trail>({
  ssr: false,
  load: () => Effect.as(Trail, "local"),
})
expectTypeOf<ReadServicesOf<typeof explicitClient>>().toBeNever()
expectTypeOf<ServicesOf<typeof explicitClient>>().toEqualTypeOf<Trail>()
const localItem = Page.define<"/local/item", string>({
  path: "/local/item",
  ssr: false,
  load: () => Effect.succeed("item"),
  view: (page, ui) => ui.el("p", {}, page.data),
})
const emptyItem = Page.define<"/local/empty">({
  path: "/local/empty",
  ssr: false,
  view: (_, ui) => ui.el("p", {}),
})
const folder = App.layout({ path: "/local", pages: [localItem, emptyItem], query, view: (_, ui) => ui.outlet() })
const localServer = Testing.server(App.define({ pages: [folder] }))
expectTypeOf<Effect.Services<typeof localServer>>().toEqualTypeOf<Scope.Scope>()

const itemQuery = Query.define("test/explicit-item", { success: Schema.String, fetch: () => Effect.succeed("item") })
const explicitQuery = Page.define<"/local/query", string>({
  path: "/local/query",
  ssr: false,
  query: () => Route.query(itemQuery, {}),
  view: (page, ui) => ui.el("p", {}, page.data),
})
expectTypeOf<(typeof explicitQuery)["~types"]["server"]>().toEqualTypeOf<false>()
const defaultQuery = Page.define<"/query", string>({
  path: "/query",
  query: () => Route.query(itemQuery, {}),
  view: (page, ui) => ui.el("p", {}, page.data),
})
expectTypeOf<(typeof defaultQuery)["~types"]["server"]>().toEqualTypeOf<true>()
const explicitFailure = Page.define<"/failure", string, undefined, undefined, string>({
  path: "/failure",
  ssr: true,
  load: { success: Schema.String, error: Schema.String, run: () => Effect.fail("closed") },
  view: (page, ui) => ui.el("p", {}, page.data),
})
expectTypeOf<ErrorOf<typeof explicitFailure>>().toEqualTypeOf<string>()

// @ts-expect-error Only a boolean can opt out of server rendering.
Route.define({ ssr: "false" })

const page = Page.define({
  path: "/trails/:name",
  params: { name: Schema.String },
  ssr: true,
  load: {
    success: Trail.success,
    error: Trail.error,
    run: ({ params }) => Trail.get(params).pipe(Effect.catchTag("InvalidQueryArgs", () => Route.redirect("/"))),
  },
  head: (state) => ({ title: state._tag === "Ready" ? state.data.title : state.error.message }),
  view: ({ data }, ui) => ui.el("h1", {}, data.title),
})
expectTypeOf<DataOf<typeof page>>().toEqualTypeOf<{ readonly title: string }>()
expectTypeOf<ErrorOf<typeof page>>().toEqualTypeOf<"missing" | "closed">()

const projected = {
  success: Schema.String,
  error: Schema.Struct({ code: Schema.String }),
  run: () => Effect.fail({ code: "missing", detail: "private" }),
}
const projectedRoute = Route.define({ ssr: true, load: projected })
expectTypeOf<ErrorOf<typeof projectedRoute>>().toEqualTypeOf<{ readonly code: string }>()
const projectedPage = Page.define({
  path: "/projected",
  ssr: true,
  load: projected,
  onLoadError: (failure) => {
    expectTypeOf(failure).toEqualTypeOf<{ readonly code: string }>()
    return "destination"
  },
  head: (state) => {
    if (state._tag === "Failed") {
      expectTypeOf(state.error).toEqualTypeOf<LoadError<{ readonly code: string }>>()
      if (state.error._tag === "LoadFailed") {
        // @ts-expect-error the public schema omits the loader's private detail
        void state.error.error.detail
      }
      return { title: state.error.message }
    }
    expectTypeOf(state.data).toEqualTypeOf<string>()
    return { title: state.data }
  },
  screens: {
    error: ({ error }, ui) => {
      type Failure = Extract<typeof error, { _tag: "LoadFailed" }>["error"]
      expectTypeOf<Failure>().toEqualTypeOf<{ readonly code: string }>()
      return ui.el("p", {}, error._tag)
    },
  },
  view: ({ data }, ui) => ui.el("p", {}, data),
})
expectTypeOf<ErrorOf<typeof projectedPage>>().toEqualTypeOf<{ readonly code: string }>()

const load = (): Effect.Effect<string, "missing" | "closed"> => Effect.fail("closed")
const success = Schema.String
const error = Schema.Literal("missing")
const view = (_: unknown, ui: Page.TemplateUI) => ui.el("p", {})
// @ts-expect-error A missing loader is not an opt-out for a query.
Page.define({ path: "/", load: undefined, query, view })
Page.define<"/", string>({
  path: "/",
  ssr: true,
  // @ts-expect-error A wider explicit success type cannot excuse an incompatible result.
  load: { success: Schema.Literal("a"), run: () => Effect.succeed("b") },
  view,
})
type Either = "missing" | "closed"
const partial = { success, error, run: load }
// Query.Source exposes Codec<T, unknown>, not the literal schema's constructor.
// This must not weaken the checks when the caller supplies type arguments.
const contract = Query.define("test/contract", {
  success: Schema.Literal("missing"),
  error: Schema.Literal("missing"),
  fetch: () => Effect.succeed("missing" as const),
})
const reused = { success, error: contract.error, run: load }
// @ts-expect-error The shared codec only covers "missing", not "closed".
Page.define<"/", string, undefined, undefined, Either>({ path: "/", ssr: true, load: reused, view })
// @ts-expect-error The shared success codec cannot encode "closed".
Route.define<string>({ ssr: true, load: { success: contract.success, run: () => Effect.succeed("closed") } })
const widened: Schema.Codec<"missing", unknown> = Schema.Literal("missing")
// @ts-expect-error Widening the constructor input does not change the decoded type.
Route.define<string>({ ssr: true, load: { success: widened, run: () => Effect.succeed("closed") } })
// @ts-expect-error A narrower failure codec cannot represent both declared errors.
Page.define<"/", string, undefined, undefined, Either>({ path: "/", ssr: true, load: partial, view })
// @ts-expect-error Route declarations check explicit channels in the same direction as Page.
Route.define<string, undefined, undefined, undefined, Either>({ ssr: true, load: partial })
// @ts-expect-error A typed SSR failure cannot be left out of the contract.
Route.define({ ssr: true, load: { success, run: load } })
// @ts-expect-error The schema is missing the "closed" branch.
Route.define({ ssr: true, load: { success, error, run: load } })
declare const optional: { error?: typeof Trail.error }
// @ts-expect-error An optional spread may leave a failure without a codec.
Route.define({ ssr: true, load: { success, ...optional, run: load } })
// @ts-expect-error Page loaders need the complete failure contract too.
Page.define({ path: "/", ssr: true, load: { success, error, run: load }, view })
Route.define({
  ssr: true,
  // @ts-expect-error A direct get can also fail to encode the arguments.
  load: { success: Trail.success, error: Trail.error, run: () => Trail.get({ name: "trail" }) },
})
// @ts-expect-error A narrower success codec must not widen to the loader's return type.
Route.define({ ssr: true, load: { success: Schema.Literal("x"), run: () => Effect.succeed("y") } })
// @ts-expect-error A query binding owns its contract.
Route.define({ query, load: { success, run: load } })
// @ts-expect-error Cache settings belong to the configured loader.
Route.define({ load, staleTime: "30 seconds" })
// @ts-expect-error SSR requires success even on an object loader.
Route.define({ ssr: true, load: { run: () => Effect.succeed(42) } })

const local = Route.define({ load: { success, run: load } })
expectTypeOf<ErrorOf<typeof local>>().toEqualTypeOf<"missing" | "closed">()
const redirect = Route.define({ ssr: true, load: { success: Schema.Never, run: () => Route.redirect("/") } })
expectTypeOf<ErrorOf<typeof redirect>>().toBeNever()

const numericPlacement = (error: number): "origin" | "destination" =>
  error.toFixed() === "2" ? "origin" : "destination"
// @ts-expect-error The loader determines the error accepted by the placement callback.
Route.define({ load: () => Effect.fail("missing"), onLoadError: numericPlacement })
Page.define({
  path: "/bad-placement",
  load: () => Effect.fail("missing"),
  // @ts-expect-error A placement callback cannot supply a public error schema.
  onLoadError: numericPlacement,
  view: (_, ui) => ui.el("p", {}),
})
// @ts-expect-error The declared query error is a string literal union.
Route.define({ query, onLoadError: numericPlacement })
