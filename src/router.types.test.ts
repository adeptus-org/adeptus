import { Effect, Schema } from "effect"
import { Route } from "./router"
import { Views } from "./router/web/advanced"

const ProjectId = Schema.String.check(Schema.isUUID()).pipe(Schema.brand("ProjectId"))
type ProjectId = typeof ProjectId.Type

const params = Schema.Struct({ id: ProjectId })
const useProjectId = (id: ProjectId) => Effect.succeed(id)
const project = Route.define("/projects/:id", {
  id: "project",
  params,
  load: ({ params }) => useProjectId(params.id),
})
export const path: "/projects/:id" = project.path

// This file is checked by tsc and never imported by the browser.
export function checkProjectLinks(validatedId: ProjectId, unvalidatedId: string) {
  project.href({ id: validatedId })
  // @ts-expect-error A string from user input still needs to go through the decoder.
  project.href({ id: unvalidatedId })
  const url = new URL("https://localhost/")
  const signal = new AbortController().signal
  const loaded: Effect.Effect<ProjectId, unknown> = project.load({ params: { id: validatedId }, search: {}, url, signal })
  // @ts-expect-error Manually invoking the loader has the same input contract as building a link.
  project.load({ params: { id: unvalidatedId }, search: {}, url, signal })
  // @ts-expect-error The path requires a parameter named id.
  project.href({ projectId: validatedId })
  // @ts-expect-error The path and schema declare different parameter names.
  Route.define("/projects/:slug", { id: "wrong-name", params, load: () => Effect.void })
  // @ts-expect-error The schema omits a parameter declared by the path.
  Route.define("/teams/:team/projects/:id", { id: "missing-key", params, load: () => Effect.void })
  return loaded
}

Route.define("/projects/:id", {
  id: "plain-string",
  params: Schema.Struct({ id: Schema.String }),
  // @ts-expect-error A plain string schema cannot guarantee the loader a ProjectId.
  load: ({ params }) => useProjectId(params.id),
})

// A route can decode the URL segment to a different type altogether.
const page = Route.define("/pages/:page", {
  id: "page",
  params: Schema.Struct({ page: Schema.FiniteFromString }),
  load: ({ params }) => Effect.succeed(params.page.toFixed(0)),
})
export function checkPageLinks() {
  page.href({ page: 2 })
  // @ts-expect-error Link builders accept the decoded type.
  page.href({ page: "2" })
}

// Errors and services are typed from the loader to the screen.
import { Context, Data } from "effect"
import type { DataOf, ErrorOf, Screen, ServicesOf } from "./router"

class NotThere extends Data.TaggedError("NotThere")<{ readonly where: "origin" | "destination" }> {}
class Catalog extends Context.Service<Catalog, { readonly find: (id: ProjectId) => Effect.Effect<string, NotThere> }>()("Catalog") {}

const typed = Route.define("/typed/:id", {
  id: "typed",
  params,
  load: ({ params }) => Effect.flatMap(Catalog, (catalog) => catalog.find(params.id)),
  // The error is NotThere, not unknown.
  onLoadError: (error) => error.where,
})
export const typedError: ErrorOf<typeof typed> = new NotThere({ where: "origin" })
export const typedData: DataOf<typeof typed> = "a string"
// The loader's requirement is the route's, and so the router's.
export const typedServices: [ServicesOf<typeof typed>] extends [Catalog] ? true : false = true

Route.define("/typed/:id", {
  id: "typed-wrong",
  params,
  load: ({ params }) => Effect.flatMap(Catalog, (catalog) => catalog.find(params.id)),
  // @ts-expect-error NotThere has no field named `placement`.
  onLoadError: (error) => error.placement,
})

export function readScreen(screen: Screen<typeof typed | typeof page>) {
  if (screen._tag === "Ready" && screen.routeId === "page") {
    const text: string = screen.data
    // @ts-expect-error The page route's params are a number.
    const wrong: string = screen.params.page
    return [text, wrong]
  }
  if (screen._tag === "Failed" && screen.routeId === "typed" && screen.error._tag === "LoadFailed") {
    const where: "origin" | "destination" = screen.error.error.where
    return [where]
  }
  return []
}

// Resources and views take their types from the route.
import type { ResourcesOf, RouterService } from "./router"

const withExtras = Route.define("/extras/:id", {
  id: "extras",
  params,
  load: ({ params }) => Effect.succeed({ title: String(params.id) }),
  resources: ({ data }) => ({ length: Effect.succeed(data.title.length), owner: Effect.fail(new NotThere({ where: "destination" })) }),
})

// The web views of a route are typed by it too, in the table that holds them.
export const extrasViews = Views.make<typeof withExtras>({
  extras: {
    view: { ready: (props) => {
      const title: string = props.data.title
      if (props.resources.length._tag === "Ready") {
        const length: number = props.resources.length.value
        return document.createTextNode(`${title} ${length}`)
      }
      if (props.resources.owner._tag === "Failed" && props.resources.owner.error._tag === "LoadFailed") {
        const where: "origin" | "destination" = props.resources.owner.error.error.where
        return document.createTextNode(where)
      }
      // @ts-expect-error No resource is named `missing`.
      return props.resources.missing
    } },
  },
})
export const extrasResources: ResourcesOf<typeof withExtras>["length"]["_tag"] = "Loading"

// persist: the schemas must describe the loader's data and the resources' values.
Route.define("/persisted/:id", {
  id: "persisted",
  params,
  load: ({ params }) => Route.output(Schema.Struct({ title: Schema.String }), Effect.succeed({ title: String(params.id) })),
  resources: () => ({ count: Effect.succeed(1) }),
  persist: { resources: { count: Schema.Number } },
})
export const persistedData: DataOf<typeof persistedWithSchema> = { title: "t" }
const persistedWithSchema = Route.define("/persisted/:id", {
  id: "persisted-typed",
  params,
  // The context is the route's: params typed by its schema.
  load: ({ params }) => Route.output(Schema.Struct({ title: Schema.String }), Effect.succeed({ title: params.id })),
})
Route.define("/persisted/:id", {
  id: "persisted-wrong",
  params,
  // @ts-expect-error The schema says a number where the loader gives { title }.
  load: ({ params }) => Route.output(Schema.Number, Effect.succeed({ title: String(params.id) })),
})
Route.define("/persisted/:id", {
  id: "persisted-misspelled",
  params,
  // @ts-expect-error A param the route does not have.
  load: ({ params }) => Route.output(Schema.String, Effect.succeed(params.missing)),
})
// The output's load keeps its error typed: onLoadError reads it.
export const outputWithError = Route.define("/persisted/:id", {
  id: "persisted-error",
  params,
  load: ({ params }) => Route.output(Schema.String, params.id === "x" ? Effect.fail(new NotThere({ where: "origin" })) : Effect.succeed("ok")),
  onLoadError: (error) => error.where,
})
export const outputError: ErrorOf<typeof outputWithError> = new NotThere({ where: "destination" })

// Actions: the input is what the schema decodes, the data is the route's, the error is the run's.
Route.define("/typed-actions/:id", {
  id: "typed-actions",
  params,
  load: () => Effect.succeed({ title: "t", count: 1 }),
  actions: ({ action }) => ({
    rename: action({
      input: Schema.Struct({ title: Schema.String }),
      optimistic: ({ data, input }) => ({ ...data, title: input.title }),
      run: ({ input, params }) => {
        const id: ProjectId = params.id
        return input.title ? Effect.succeed(id) : Effect.fail(new NotThere({ where: "origin" }))
      },
      invalidates: ({ result }) => [`project:${result}`],
    }),
    wrong: action({
      input: Schema.Struct({ title: Schema.String }),
      // @ts-expect-error The optimistic value must be the route's data.
      optimistic: ({ input }) => input.title,
      run: () => Effect.void,
    }),
  }),
})

// Pages: one per route of the tree, typed by it --------------------------------
import { Layer } from "effect"
import { InvalidPages, Page, RootNotFound, start, WebRouter } from "./router/web"
import type { InvalidRoutes, NavigationUnsupported } from "./router"

const inner = Route.define("/extras/:id/inner", { id: "inner", params, load: () => Effect.succeed(1) })
const shell = Route.define("/extras/:id", { id: "shell", params, load: () => Effect.succeed({ name: "s" }), children: [inner] })
const tree = [shell, typed] as const

// Inline: the props come from the route, the data, the params and the typed error.
const shellPage = Page.of(shell, {
  views: {
    ready: (props) => {
      const name: string = props.data.name
      const id: ProjectId = props.params.id
      // @ts-expect-error The loader gives no `title`.
      props.data.title
      return document.createTextNode(`${name} ${id}`)
    },
    frame: (props) => document.createTextNode(props.params.id),
  },
})
const innerPage = Page.of(inner, { views: { ready: (props) => document.createTextNode(props.data.toFixed(0)) } })
const typedPage = Page.of(typed, {
  views: {
    ready: (props) => document.createTextNode(props.data),
    error: (props) => {
      if (props.error._tag === "LoadFailed") {
        const where: "origin" | "destination" = props.error.error.where
        return document.createTextNode(where)
      }
      return document.createTextNode(props.error.message)
    },
  },
})

// Declared apart, by the route and the state.
const shellReady: Page.View<typeof shell, "ready"> = (props) => document.createTextNode(props.data.name)
Page.of(shell, { views: { ready: shellReady } })
Page.of(shell, { views: { ready: Page.lazy(() => Promise.resolve(shellReady)) } })

// A view that asks for what the loader does not give is refused, given at once or lazily.
const wantsTitle = (props: { readonly data: { readonly title: string } }) => document.createTextNode(props.data.title)
// @ts-expect-error `shell` gives { name }, not { title }.
Page.of(shell, { views: { ready: wantsTitle } })
// @ts-expect-error The same, through a module loaded later.
Page.of(shell, { views: { ready: Page.lazy(() => Promise.resolve(wantsTitle)) } })

export function startTyped(catalog: Layer.Layer<Catalog>) {
  // Every route of the tree, the layout's child included, has its page.
  const ok = WebRouter.layer({ routes: tree, pages: [shellPage, innerPage, typedPage], root: "#view" })
  // The layer needs what the loaders need, and fails with what starting can fail with.
  const services: Layer.Layer<WebRouter, NavigationUnsupported | InvalidPages | InvalidRoutes | RootNotFound, Catalog> = ok
  // @ts-expect-error Without Catalog it is not a whole app.
  const whole: Layer.Layer<WebRouter, NavigationUnsupported | InvalidPages | InvalidRoutes | RootNotFound> = ok
  // @ts-expect-error The child `inner` has no page.
  WebRouter.layer({ routes: tree, pages: [shellPage, typedPage], root: "#view" })
  // @ts-expect-error `page` is not a route of the tree.
  WebRouter.layer({ routes: tree, pages: [shellPage, innerPage, typedPage, Page.of(page, { views: { ready: () => document.createTextNode("") } })], root: "#view" })

  // start: the loaders' services are required, and typed.
  void start({ routes: tree, pages: [shellPage, innerPage, typedPage], root: "#view", provide: catalog })
  // @ts-expect-error `typed` needs Catalog.
  void start({ routes: tree, pages: [shellPage, innerPage, typedPage], root: "#view" })
  // A tree that needs nothing needs no `provide`.
  void start({ routes: [page], pages: [Page.of(page, { views: { ready: (props) => document.createTextNode(props.data) } })], root: "#view" })

  // The service, typed by the routes.
  const program = Effect.gen(function*() {
    const router = yield* WebRouter.typed(tree)
    const screen = router.snapshot().screen
    if (screen._tag === "Ready" && screen.routeId === "inner") {
      const value: number = screen.data
      return value
    }
    return 0
  })
  return [services, whole, program]
}

// Search: the query, typed by its schema ----------------------------------------
const listed = Route.define("/listed", {
  id: "listed",
  search: Schema.Struct({ page: Schema.FiniteFromString, q: Schema.optional(Schema.String) }),
  load: ({ search }) => {
    const page: number = search.page
    const q: string | undefined = search.q
    // @ts-expect-error The query has no field named `sort`.
    search.sort
    return Effect.succeed({ page, q })
  },
  key: ({ search }) => `listed:${search.page}`,
})
const browsed = Route.define("/browsed/:id", {
  id: "browsed",
  params,
  search: Schema.Struct({ tab: Schema.optional(Schema.Literals(["a", "b"])) }),
  load: ({ params, search }) => Effect.succeed(`${params.id} ${search.tab}`),
})
export function checkSearchLinks(id: ProjectId) {
  listed.href({ search: { page: 2 } })
  // @ts-expect-error `page` is required: the link needs its query.
  listed.href()
  // @ts-expect-error The query's `page` is a number, decoded and encoded by the schema.
  listed.href({ search: { page: "2" } })
  // @ts-expect-error No field named `sort`.
  listed.href({ search: { page: 1, sort: "asc" } })
  // Every field optional: the query may be left out.
  browsed.href({ id })
  browsed.href({ id }, { search: { tab: "b" } })
  // @ts-expect-error "c" is not a tab.
  browsed.href({ id }, { search: { tab: "c" } })
  // @ts-expect-error A route without a search schema takes no query.
  page.href({ page: 1 }, { search: { x: "1" } })
}
Page.of(listed, {
  views: {
    ready: (props) => {
      const page: number = props.search.page
      // @ts-expect-error The query is decoded: `page` is a number.
      const text: string = props.search.page
      return document.createTextNode(`${page} ${text} ${props.data.q}`)
    },
    loading: (props) => document.createTextNode(String(props.search.page)),
  },
})

// An action's schema decodes text: a field that is not text on its encoded side is refused.
Route.define("/numbers", {
  id: "numbers",
  load: () => Effect.succeed(1),
  actions: ({ action }) => ({
    fine: action({ input: Schema.Struct({ count: Schema.FiniteFromString }), run: ({ input }) => Effect.succeed(input.count) }),
    // @ts-expect-error A form field is never a number before it is decoded.
    wrong: action({ input: Schema.Struct({ count: Schema.Number }), run: () => Effect.void }),
  }),
})

// The app's own error view is typed by the errors of every route of the tree.
export const typedErrorView = WebRouter.layer({
  routes: tree,
  pages: [shellPage, innerPage, typedPage],
  root: "#view",
  errorView: (props) => {
    if (props.error._tag === "LoadFailed") {
      const where: "origin" | "destination" = props.error.error.where
      return document.createTextNode(where)
    }
    return document.createTextNode(props.error.message)
  },
})

// A view that asks for a resource its route does not declare is refused.
import type { ResourceState } from "./router"
import type { ViewProps as Props } from "./router/web"
const wantsOwner = (props: Props<{ readonly id: ProjectId }, { readonly title: string }, { readonly owner: ResourceState<string, never> }>) =>
  document.createTextNode(props.resources.owner._tag)
// @ts-expect-error `extras` declares `length` and `owner` (which can fail), not an `owner` that cannot.
Page.of(withExtras, { views: { ready: wantsOwner } })
const wantsExtra = (props: Props<{ readonly id: ProjectId }, { readonly title: string }, ResourcesOf<typeof withExtras> & { readonly extra: ResourceState<number, never> }>) =>
  document.createTextNode(props.resources.extra._tag)
// @ts-expect-error No resource is named `extra`.
Page.of(withExtras, { views: { ready: wantsExtra } })
const exact = (props: Props<{ readonly id: ProjectId }, { readonly title: string }, ResourcesOf<typeof withExtras>>) =>
  document.createTextNode(props.data.title)
Page.of(withExtras, { views: { ready: exact } })

// The layouts around a page are typed by their routes.
import type { RoutesOf as TreeRoutes } from "./router"
export function readLayouts(screen: Screen<TreeRoutes<(typeof tree)[number]>>) {
  if (screen._tag !== "Ready") return null
  for (const layout of screen.layouts) {
    // Only the tree's layouts can be around a page: `inner` and `typed` have no children.
    const only: "shell" = layout.routeId
    if (layout.routeId === only) {
      const name: string = layout.data.name
      const id: ProjectId = layout.params.id
      // @ts-expect-error The layout's data has no `title`.
      layout.data.title
      return [name, id]
    }
  }
  return null
}

// router.act: by the route and the name of one of its actions, typed by it.
const acting = Route.define("/acting/:id", {
  id: "acting",
  params,
  load: () => Effect.succeed({ title: "t" }),
  actions: ({ action }) => ({
    rename: action({
      input: Schema.Struct({ title: Schema.String }),
      run: ({ input }) => input.title ? Effect.succeed(input.title.length) : Effect.fail(new NotThere({ where: "origin" })),
    }),
  }),
})
export const acted = (router: RouterService<typeof acting | typeof page>, id: ProjectId) =>
  Effect.gen(function*() {
    const length: number = yield* router.act(acting, "rename", acting.href({ id }), { title: "x" })
    return length
  }).pipe(
    Effect.catchTag("ActionFailed", (failure) => {
      const where: "origin" | "destination" = failure.error.where
      return Effect.succeed(where.length)
    }),
  )
export function actWrongly(router: RouterService<typeof acting | typeof page>, id: ProjectId) {
  // @ts-expect-error `acting` has no action named `remove`.
  router.act(acting, "remove", acting.href({ id }))
  // @ts-expect-error The page route declares no actions.
  router.act(page, "rename", page.href({ page: 1 }))
}

// link: the same address as href, its failure in E.
import type { InvalidRouteParams, InvalidSearch } from "./router"
export function checkLinks(id: ProjectId) {
  const linked: Effect.Effect<string, InvalidRouteParams | InvalidSearch> = listed.link({ search: { page: 2 } })
  // @ts-expect-error The same input contract as href: `page` is a number.
  listed.link({ search: { page: "2" } })
  // @ts-expect-error And the same required params.
  browsed.link()
  return [linked, browsed.hrefResult({ id })]
}

// A route that reads a query: its data, error and services are the query's, and it
// names no key, freshness or tags of its own, which are the query's too.
import { Query } from "./router"
class QueryMissing extends Schema.TaggedError<QueryMissing>()("QueryMissing", {}) {}
const Item = Schema.Struct({ id: ProjectId, title: Schema.String })
class ItemById extends Query.Service<ItemById>()("types/ItemById", {
  args: { id: ProjectId },
  success: Item,
  error: QueryMissing,
  staleTime: "1 minute",
}) {}
export function checkRouteQuery() {
  // params is typed by the route's own schema, the arguments by the query's.
  const read = Route.define("/q/:id", { id: "read", params, load: ({ params }) => Route.query(ItemById, { id: params.id }) })
  const data: [DataOf<typeof read>] extends [typeof Item.Type] ? true : false = true
  const error: [ErrorOf<typeof read>] extends [QueryMissing] ? true : false = true
  const services: [ServicesOf<typeof read>] extends [ItemById] ? true : false = true
  // @ts-expect-error The route's params have no `misspelled`.
  Route.define("/q/:id", { id: "misspelled", params, load: ({ params }) => Route.query(ItemById, { id: params.misspelled }) })
  // @ts-expect-error The query's args want a ProjectId, not any string.
  Route.define("/q/:id", { id: "unbranded", params, load: ({ params }) => Route.query(ItemById, { id: String(params.id) }) })
  // @ts-expect-error The query's args have no `slug`.
  Route.define("/q/:id", { id: "extra", params, load: ({ params }) => Route.query(ItemById, { id: params.id, slug: "x" }) })
  // @ts-expect-error The key is the query's entry.
  Route.define("/q/:id", { id: "keyed", params, load: ({ params }) => Route.query(ItemById, { id: params.id }), key: () => "x" })
  // @ts-expect-error How long it is fresh is the query's staleTime.
  Route.define("/q/:id", { id: "timed", params, load: ({ params }) => Route.query(ItemById, { id: params.id }), staleTime: "1 second" })
  return [data, error, services]
}

// Guards give their branch services: a child reads what its layout's guard gave, and
// the app is not asked for it; a route outside the branch still is.
class Viewer extends Context.Service<Viewer, string>()("types/Viewer") {}
const giveViewer = Route.guard(Effect.succeed(Context.make(Viewer, "viewer")))
const readsViewer = Route.define("/guarded/child", {
  id: "reads-viewer",
  load: () => Effect.gen(function*() { return yield* Viewer }),
})
const guardedLayout = Route.define("/guarded", { id: "guarded", load: () => Effect.void, guards: [giveViewer], children: [readsViewer] })
const unguarded = Route.define("/alone", { id: "alone", load: () => Effect.gen(function*() { return yield* Viewer }) })
export const branchGiven: [Viewer] extends [ServicesOf<typeof guardedLayout>] ? false : true = true
export const siblingAsks: [Viewer] extends [ServicesOf<typeof unguarded>] ? true : false = true
