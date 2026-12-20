import { Effect, Schema } from "effect"
import { Query, Route } from "../../src"
import { Views } from "../../src/web/advanced"

const ProjectId = Schema.String.check(Schema.isUUID()).pipe(Schema.brand("ProjectId"))
type ProjectId = typeof ProjectId.Type

const params = Schema.Struct({ id: ProjectId })
const useProjectId = (id: ProjectId) => Effect.succeed(id)
const project = Route.define({
  id: "project",
  params,
  load: ({ params }) => useProjectId(params.id),
})

// This file is checked by tsc and never imported by the browser.
export function checkProjectLinks(validatedId: ProjectId, unvalidatedId: string) {
  links.href(project, { id: validatedId })
  // @ts-expect-error A string from user input still needs to go through the decoder.
  links.href(project, { id: unvalidatedId })
  const url = new URL("https://localhost/")
  const signal = new AbortController().signal
  const loaded: Effect.Effect<ProjectId, unknown> = project.load({
    params: { id: validatedId },
    search: {},
    url,
    signal,
  })
  // @ts-expect-error Manually invoking the loader has the same input contract as building a link.
  project.load({ params: { id: unvalidatedId }, search: {}, url, signal })
  // @ts-expect-error The route's params are named id.
  links.href(project, { projectId: validatedId })
  const named = Route.define({ id: "named", params, load: () => Effect.void })
  // @ts-expect-error The path and schema declare different parameter names.
  Route.tree([{ path: "/projects/:slug", route: named }])
  // @ts-expect-error The schema omits a parameter declared by the path.
  Route.tree([{ path: "/teams/:team/projects/:id", route: named }])
  // @ts-expect-error A param the schema names that the path does not have.
  Route.tree([{ path: "/projects", route: named }])
  // Inherited: a child's path is its layout's and its own, and its schema names both.
  const team = Route.define({ id: "team", params: Schema.Struct({ team: Schema.String }), load: () => Effect.void })
  const member = Route.define({
    id: "member",
    params: Schema.Struct({ team: Schema.String, id: ProjectId }),
    load: () => Effect.void,
  })
  Route.tree([{ path: "/teams/:team", layout: team, children: [{ path: "members/:id", route: member }] }])
  // @ts-expect-error The child under it names only its own, not its layout's `team`.
  Route.tree([{ path: "/teams/:team", layout: team, children: [{ path: "members/:id", route: named }] }])
  // @ts-expect-error An index is at its layout's path: `member` asks for an `id` it does not have.
  Route.tree([{ path: "/teams/:team", layout: team, index: member }])
  return loaded
}

Route.define({
  id: "plain-string",
  params: Schema.Struct({ id: Schema.String }),
  // @ts-expect-error A plain string schema cannot guarantee the loader a ProjectId.
  load: ({ params }) => useProjectId(params.id),
})

// A route can decode the URL segment to a different type altogether.
const page = Route.define({
  id: "page",
  params: Schema.Struct({ page: Schema.FiniteFromString }),
  load: ({ params }) => Effect.succeed(params.page.toFixed(0)),
})
export function checkPageLinks() {
  links.href(page, { page: 2 })
  // @ts-expect-error Link builders accept the decoded type.
  links.href(page, { page: "2" })
}

// Errors and services are typed from the loader to the screen.
import { Context, Data } from "effect"
import type {
  DataOf,
  ErrorOf,
  Given,
  GivenAt,
  RouteTree,
  RoutesOfTree,
  Screen,
  ServicesOf,
  ServicesOfTree,
} from "../../src"

class NotThere extends Data.TaggedError("NotThere")<{ readonly where: "origin" | "destination" }> {}
class Catalog extends Context.Service<Catalog, { readonly find: (id: ProjectId) => Effect.Effect<string, NotThere> }>()(
  "Catalog",
) {}

const typed = Route.define({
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

Route.define({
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
import type { ReadServicesOf, ResourceDelivery, ResourcesOf, RouteQuery, RouterService } from "../../src"

class Gone extends Schema.TaggedError<Gone>()("Gone", { where: Schema.Literals(["origin", "destination"]) }) {}
class LengthOf extends Query.Service<LengthOf>()("types/LengthOf", {
  args: { title: Schema.String },
  success: Schema.Number,
}) {}
class OwnerOfExtras extends Query.Service<OwnerOfExtras>()("types/OwnerOfExtras", {
  success: Schema.String,
  error: Gone,
}) {}
const withDelivery = Route.define({
  id: "delivery",
  resources: () => ({
    owner: Route.query(OwnerOfExtras, {}, { delivery: "client" }),
    count: Route.query(LengthOf, { title: "article" }, { delivery: "hydrate-no-store" }),
  }),
})
const explicitAuto = Route.define({
  id: "explicit-auto",
  resources: () => ({ owner: Route.query(OwnerOfExtras, {}, { delivery: "auto" }) }),
})
export const readsAuto = (owner: OwnerOfExtras): ReadServicesOf<typeof explicitAuto> => owner
export const acceptsClientService = (owner: OwnerOfExtras): ServicesOf<typeof withDelivery> => owner
// @ts-expect-error The server does not require the browser-only service.
export const needsClientOnServer = (owner: OwnerOfExtras): ReadServicesOf<typeof withDelivery> => owner
export const readsCount = (length: LengthOf): ReadServicesOf<typeof withDelivery> => length
// @ts-expect-error A resource's input still has to match the source schema.
Route.query(LengthOf, { title: 42 }, { delivery: "hydrate-no-store" })
// @ts-expect-error The initial delivery policy is restricted to deferred resources.
Route.define({ id: "not-a-resource", query: () => Route.query(OwnerOfExtras, {}, { delivery: "client" }) })

// @ts-expect-error A policy must name a supported delivery mode.
Route.query(OwnerOfExtras, {}, { delivery: "once" })
// @ts-expect-error Explicit options require delivery.
Route.query(OwnerOfExtras, {}, {})
// @ts-expect-error A single literal cannot be combined with a second policy.
Route.query(OwnerOfExtras, {}, { delivery: "client", hydrateNoStore: true })
Route.define({
  id: "not-a-resource-either",
  // @ts-expect-error Hydration consent only applies to deferred resources.
  query: () => Route.query(OwnerOfExtras, {}, { delivery: "hydrate-no-store" }),
})

// A runtime policy may still read on the server. Only a statically known
// SSR opt-out can remove the service from the server's requirements.
export function checkDynamicDelivery(delivery: ResourceDelivery, owner: OwnerOfExtras) {
  const resource = Route.query(OwnerOfExtras, {}, { delivery })
  const route = Route.define({ id: "dynamic-delivery", resources: () => ({ owner: resource }) })
  const required: ReadServicesOf<typeof route> = owner
  // @ts-expect-error A dynamic policy is also restricted to deferred resources.
  Route.define({ id: "dynamic-loader", query: () => resource })
  return required
}

const withExtras = Route.define({
  id: "extras",
  params,
  load: ({ params }) => Effect.succeed({ title: String(params.id) }),
  resources: ({ data }) => ({
    length: Route.query(LengthOf, { title: data.title }),
    owner: Route.query(OwnerOfExtras, {}),
  }),
})
Route.define({
  id: "extras-effect",
  params,
  load: () => Effect.succeed({ title: "t" }),
  // @ts-expect-error A resource is a query's entry (Route.query), never a bare Effect.
  resources: () => ({ count: Effect.succeed(1) }),
})

// The web views of a route are typed by it too, in the table that holds them.
export const extrasViews = Views.make(Route.tree([{ path: "/:id", route: withExtras }]), {
  extras: {
    view: {
      ready: (props) => {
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
      },
    },
  },
})
export const extrasResources: ResourcesOf<typeof withExtras>["length"]["_tag"] = "Loading"

// persist: a policy, with no schemas: what is kept is each query's own.
Route.define({
  id: "persisted",
  params,
  query: ({ params }) => Route.query(ItemById, { id: params.id }),
  resources: ({ data }) => ({ length: Route.query(LengthOf, { title: String(data) }) }),
  persist: true,
})
Route.define({
  id: "persisted-schema",
  params,
  load: () => Effect.succeed({ title: "t" }),
  // @ts-expect-error No schemas in the route: a load of its own is not kept.
  persist: { data: Schema.Struct({ title: Schema.String }) },
})

// Actions: the input is what the schema decodes, the data is the route's, the error is the run's.
const projectTag = Query.tag("project", { id: ProjectId })
Route.define({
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
      invalidates: ({ result }) => [projectTag({ id: result })],
    }),
    wrong: action({
      input: Schema.Struct({ title: Schema.String }),
      // @ts-expect-error The optimistic value must be the route's data.
      optimistic: ({ input }) => input.title,
      run: () => Effect.void,
    }),
  }),
})

// The app: one page per route of the tree, by its id, typed by it -------------
import { Layer } from "effect"
import {
  BrowserNavigation,
  InvalidPages,
  NavigationUnsupported,
  NoDocument,
  Page,
  RootNotFound,
  start,
  WebRouter,
} from "../../src/web"
import type { Platform, PlatformError, PlatformOptions } from "../../src/web"
import type { InvalidRoutes } from "../../src"
import { Session, Router } from "../../src"
import type { TreeEntry, ValidEntries } from "../../src"
import * as Navigation from "../../src/navigation"

// Each app names its router: a service of its own, typed by its tree.
let made = 0
const routerOf = <const Entries extends ReadonlyArray<TreeEntry>>(entries: Entries & ValidEntries<Entries>) => {
  class TypesRouter extends Router.Service<TypesRouter>()(`types/router/${made++}`, Route.tree<Entries>(entries)) {}
  return TypesRouter
}

const inner = Route.define({ id: "inner", params, load: () => Effect.succeed(1) })
const shell = Route.define({ id: "shell", params, load: () => Effect.succeed({ name: "s" }) })
const tree = [
  { path: "/extras/:id", layout: shell, children: [{ path: "inner", route: inner }] },
  { path: "/typed/:id", route: typed },
] as const
class App extends Router.Service<App>()("types/App", Route.tree(tree)) {}

// Inline: the props come from the route, the data, the params and the typed error.
const app = WebRouter.define({
  router: App,
  pages: {
    shell: {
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
    },
    // The layout's child has its page too, under its own id.
    inner: { views: { ready: (props) => document.createTextNode(props.data.toFixed(0)) } },
    typed: {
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
    },
  },
  // The app's own error view is typed by the errors of every route of the tree.
  screens: {
    error: (props) => {
      if (props.error._tag === "LoadFailed") {
        const where: "origin" | "destination" = props.error.error.where
        return document.createTextNode(where)
      }
      return document.createTextNode(props.error.message)
    },
  },
})

// Declared apart, by the route and the state: what a `pages.ts` of its own holds.
const shellReady: Page.View<typeof shell, "ready"> = (props) => document.createTextNode(props.data.name)
const innerReady: Page.View<typeof inner> = (props) => document.createTextNode(String(props.data))
const typedReady: Page.View<typeof typed> = (props) => document.createTextNode(props.data)
const pages = {
  shell: { views: { ready: shellReady } },
  inner: { views: { ready: innerReady } },
  typed: { views: { ready: typedReady } },
}
WebRouter.define({ router: App, pages })
WebRouter.define({
  router: App,
  pages: { ...pages, shell: { views: { ready: Page.lazy(() => Promise.resolve(shellReady)) } } },
})

// A view that asks for what the loader does not give is refused, given at once or lazily.
const wantsTitle = (props: { readonly data: { readonly title: string } }) => document.createTextNode(props.data.title)
// @ts-expect-error `shell` gives { name }, not { title }.
WebRouter.define({ router: App, pages: { ...pages, shell: { views: { ready: wantsTitle } } } })
WebRouter.define({
  router: App,
  // @ts-expect-error The same, through a module loaded later.
  pages: { ...pages, shell: { views: { ready: Page.lazy(() => Promise.resolve(wantsTitle)) } } },
})
// @ts-expect-error Another route's view, whose props are not this route's.
WebRouter.define({ router: App, pages: { ...pages, inner: { views: { ready: typedReady } } } })

// Every route of the tree has its page, the layout's child included, and no other.
const { inner: _innerPage, ...withoutInner } = pages
// @ts-expect-error The child `inner` has no page.
WebRouter.define({ router: App, pages: withoutInner })
// @ts-expect-error `page` is not a route of the tree: written in the record.
WebRouter.define({ router: App, pages: { ...pages, page: { views: { ready: () => document.createTextNode("") } } } })
const stray = { page: { views: { ready: () => document.createTextNode("") } } }
// @ts-expect-error Nor brought in by a spread.
WebRouter.define({ router: App, pages: { ...pages, ...stray } })
const withStray = { ...pages, ...stray }
// @ts-expect-error Nor in a variable.
WebRouter.define({ router: App, pages: withStray })

// Pages made by an Effect: what it asks for is the app's to provide, inline views typed alike.
class Language extends Context.Service<Language, { readonly greet: (name: string) => string }>()("test/Language") {}
const localized = WebRouter.define({
  router: App,
  pages: Effect.map(Language, (language) => ({
    shell: { views: { ready: (props) => document.createTextNode(language.greet(props.data.name)) } },
    inner: { views: { ready: (props) => document.createTextNode(props.data.toFixed(0)) } },
    typed: { views: { ready: (props) => document.createTextNode(props.data) } },
  })),
})

export function startTyped(catalog: Layer.Layer<Catalog>, language: Layer.Layer<Language>) {
  const ok = WebRouter.layer(app, { root: "#view" }).pipe(Layer.provide(WebRouter.platform()))
  // The layer needs what the loaders need and the session it follows, and fails with
  // what starting can fail with.
  const services: Layer.Layer<
    App,
    NavigationUnsupported | NoDocument | InvalidPages | InvalidRoutes | RootNotFound,
    Catalog | Session.SessionIdentity
  > = ok
  // @ts-expect-error Without Catalog it is not a whole app.
  const whole: Layer.Layer<App, NavigationUnsupported | NoDocument | InvalidPages | InvalidRoutes | RootNotFound> = ok
  // Pages made by an Effect: what they ask for is asked of the mount too.
  const withLanguage: Layer.Layer<App, MountErrors, Platform | Session.SessionIdentity | Catalog | Language> =
    WebRouter.layer(localized, { root: "#view" })
  // @ts-expect-error Language is asked for.
  const withoutLanguage: Layer.Layer<App, MountErrors, Platform | Session.SessionIdentity | Catalog> = WebRouter.layer(
    localized,
    { root: "#view" },
  )
  // @ts-expect-error The session is asked for: a router never follows one by default.
  const withoutSession: Layer.Layer<App, MountErrors, Platform | Catalog | Language> = WebRouter.layer(localized, {
    root: "#view",
  })

  // start: the loaders' and the pages' services are required, and typed.
  void start(app, { root: "#view", provide: catalog })
  // @ts-expect-error `typed` needs Catalog.
  void start(app, { root: "#view" })
  void start(localized, { root: "#view", provide: Layer.merge(catalog, language) })
  // @ts-expect-error The pages need Language.
  void start(localized, { root: "#view", provide: catalog })
  // A tree that needs nothing needs no `provide`.
  void start(
    WebRouter.define({
      router: routerOf([{ path: "/pages/:page", route: page }]),
      pages: { page: { views: { ready: (props) => document.createTextNode(props.data) } } },
    }),
    { root: "#view" },
  )

  // The service is the router's own class, typed by its tree: no page is imported. It
  // gives app code's face alone: what a renderer draws from is a key of its own.
  const program = Effect.gen(function* () {
    const router = yield* App
    // @ts-expect-error The router's service is its Navigator: no snapshot, no subscribe.
    router.snapshot
    // @ts-expect-error Nor the first screen a host waits on.
    router.firstScreen
    yield* (yield* App.FirstScreen).firstScreen
    const screen = (yield* App.Drawing).snapshot().screen
    if (screen._tag === "Ready" && screen.routeId === "inner") {
      const value: number = screen.data
      return value
    }
    return 0
  })
  return [services, whole, withLanguage, withoutLanguage, withoutSession, program]
}

// The router's type, named by the app: its Navigator.
export function readInner(router: WebRouter.Of<typeof app>, drawing: Context.Service.Shape<typeof app.router.Drawing>) {
  const navigated: Effect.Effect<unknown, unknown> = router.navigate("/")
  const screen = drawing.snapshot().screen
  // @ts-expect-error No route of the app has this id.
  const unknown: boolean = screen._tag === "Ready" && screen.routeId === "nowhere"
  return [unknown, navigated, screen._tag === "Ready" && screen.routeId === "inner" && screen.data.toFixed(0)]
}
type MountErrors = InvalidPages | InvalidRoutes | RootNotFound

// The platform says how the browser's history commits only when it is the browser's.
export function platforms(options: PlatformOptions) {
  const browser: Layer.Layer<Platform | BrowserNavigation, PlatformError> = WebRouter.platform({
    cache: Caches.memory,
    navigationMode: "native",
  })
  const byDefault: Layer.Layer<Platform | BrowserNavigation, PlatformError> = WebRouter.platform()
  const memory: Layer.Layer<Platform, PlatformError> = WebRouter.platform({
    navigation: Navigation.layerMemory("https://app.test/"),
  })
  // @ts-expect-error A history of the app's own says nothing of how the browser's commits.
  const memoryMode: Layer.Layer<Platform | BrowserNavigation, PlatformError> = WebRouter.platform({
    navigation: Navigation.layerMemory("https://app.test/"),
  })
  // Options known only when it runs: the platform, never more.
  const given: Layer.Layer<Platform, PlatformError> = WebRouter.platform(options)
  // @ts-expect-error Its history may be the app's own.
  const givenMode: Layer.Layer<Platform | BrowserNavigation, PlatformError> = WebRouter.platform(options)
  return [browser, byDefault, memory, memoryMode, given, givenMode]
}

// Search: the query, typed by its schema ----------------------------------------
const listed = Route.define({
  id: "listed",
  search: Schema.Struct({ page: Schema.FiniteFromString, q: Schema.optional(Schema.String) }),
  load: {
    key: ({ search }) => `listed:${search.page}`,
    run: ({ search }) => {
      const page: number = search.page
      const q: string | undefined = search.q
      // @ts-expect-error The query has no field named `sort`.
      search.sort
      return Effect.succeed({ page, q })
    },
  },
})
const browsed = Route.define({
  id: "browsed",
  params,
  search: Schema.Struct({ tab: Schema.optional(Schema.Literals(["a", "b"])) }),
  load: ({ params, search }) => Effect.succeed(`${params.id} ${search.tab}`),
})
export function checkSearchLinks(id: ProjectId) {
  links.href(listed, { search: { page: 2 } })
  // @ts-expect-error `page` is required: the link needs its query.
  links.href(listed)
  // @ts-expect-error The query's `page` is a number, decoded and encoded by the schema.
  links.href(listed, { search: { page: "2" } })
  // @ts-expect-error No field named `sort`.
  links.href(listed, { search: { page: 1, sort: "asc" } })
  // Every field optional: the query may be left out.
  links.href(browsed, { id })
  links.href(browsed, { id }, { search: { tab: "b" } })
  // @ts-expect-error "c" is not a tab.
  links.href(browsed, { id }, { search: { tab: "c" } })
  // @ts-expect-error A route without a search schema takes no query.
  links.href(page, { page: 1 }, { search: { x: "1" } })
}
WebRouter.define({
  router: routerOf([{ path: "/listed", route: listed }]),
  pages: {
    listed: {
      views: {
        ready: (props) => {
          const page: number = props.search.page
          // @ts-expect-error The query is decoded: `page` is a number.
          const text: string = props.search.page
          return document.createTextNode(`${page} ${text} ${props.data.q}`)
        },
        loading: (props) => document.createTextNode(String(props.search.page)),
      },
    },
  },
})

// An action's schema decodes text: a field that is not text on its encoded side is refused.
Route.define({
  id: "numbers",
  load: () => Effect.succeed(1),
  actions: ({ action }) => ({
    fine: action({
      input: Schema.Struct({ count: Schema.FiniteFromString }),
      run: ({ input }) => Effect.succeed(input.count),
    }),
    // @ts-expect-error A form field is never a number before it is decoded.
    wrong: action({ input: Schema.Struct({ count: Schema.Number }), run: () => Effect.void }),
  }),
})

// A view that asks for a resource its route does not declare is refused.
import type { ResourceState } from "../../src"
import type { ViewProps as Props } from "../../src/web"
const wantsOwner = (
  props: Props<
    { readonly id: ProjectId },
    { readonly title: string },
    { readonly owner: ResourceState<string, never> }
  >,
) => document.createTextNode(props.resources.owner._tag)
WebRouter.define({
  router: routerOf([{ path: "/extras/:id", route: withExtras }]),
  // @ts-expect-error `extras` declares `length` and `owner` (which can fail), not an `owner` that cannot.
  pages: { extras: { views: { ready: wantsOwner } } },
})
const wantsExtra = (
  props: Props<
    { readonly id: ProjectId },
    { readonly title: string },
    ResourcesOf<typeof withExtras> & { readonly extra: ResourceState<number, never> }
  >,
) => document.createTextNode(props.resources.extra._tag)
WebRouter.define({
  router: routerOf([{ path: "/extras/:id", route: withExtras }]),
  // @ts-expect-error No resource is named `extra`.
  pages: { extras: { views: { ready: wantsExtra } } },
})
const exact = (props: Props<{ readonly id: ProjectId }, { readonly title: string }, ResourcesOf<typeof withExtras>>) =>
  document.createTextNode(props.data.title)
WebRouter.define({
  router: routerOf([{ path: "/extras/:id", route: withExtras }]),
  pages: { extras: { views: { ready: exact } } },
})

// The layouts around a page are typed by their routes.
import type { RoutesOfApp } from "../../src/web"
export function readLayouts(screen: Screen<RoutesOfApp<typeof app>>) {
  if (screen._tag !== "Ready") return null
  for (const layout of screen.layouts) {
    // Only the tree's layouts can be around a page: `inner` and `typed` are mounted as pages.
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
const acting = Route.define({
  id: "acting",
  params,
  load: () => Effect.succeed({ title: "t" }),
  actions: ({ action }) => ({
    rename: action({
      input: Schema.Struct({ title: Schema.String }),
      run: ({ input }) =>
        input.title ? Effect.succeed(input.title.length) : Effect.fail(new NotThere({ where: "origin" })),
    }),
  }),
})
// The routes above, each at its path: what their links are built with.
const links = Route.tree([
  { path: "/projects/:id", route: project },
  { path: "/pages/:page", route: page },
  { path: "/listed", route: listed },
  { path: "/browsed/:id", route: browsed },
  { path: "/acting/:id", route: acting },
])
export const acted = (router: RouterService<typeof acting | typeof page>, id: ProjectId) =>
  Effect.gen(function* () {
    const length: number = yield* router.act(acting, "rename", links.href(acting, { id }), { title: "x" })
    return length
  }).pipe(
    Effect.catchTag("ActionFailed", (failure) => {
      const where: "origin" | "destination" = failure.error.where
      return Effect.succeed(where.length)
    }),
  )
export function actWrongly(router: RouterService<typeof acting | typeof page>, id: ProjectId) {
  // @ts-expect-error `acting` has no action named `remove`.
  router.act(acting, "remove", links.href(acting, { id }))
  // @ts-expect-error The page route declares no actions.
  router.act(page, "rename", links.href(page, { page: 1 }))
}

// link: the same address as href, its failure in E.
import type { HrefError } from "../../src"
export function checkLinks(id: ProjectId) {
  const linked: Effect.Effect<string, HrefError> = links.link(listed, { search: { page: 2 } })
  // @ts-expect-error The same input contract as href: `page` is a number.
  links.link(listed, { search: { page: "2" } })
  // @ts-expect-error And the same required params.
  links.link(browsed)
  return [linked, links.hrefResult(browsed, { id })]
}

// A route that reads a query: its data, error and services are the query's, and it
// names no key, freshness or tags of its own, which are the query's too.
import * as Caches from "../../src/cache"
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
  const read = Route.define({ id: "read", params, query: ({ params }) => Route.query(ItemById, { id: params.id }) })
  const data: [DataOf<typeof read>] extends [typeof Item.Type] ? true : false = true
  const error: [ErrorOf<typeof read>] extends [QueryMissing] ? true : false = true
  const services: [ServicesOf<typeof read>] extends [ItemById] ? true : false = true
  // @ts-expect-error The route's params have no `misspelled`.
  Route.define({ id: "misspelled", params, query: ({ params }) => Route.query(ItemById, { id: params.misspelled }) })
  // @ts-expect-error The query's args want a ProjectId, not any string.
  Route.define({ id: "unbranded", params, query: ({ params }) => Route.query(ItemById, { id: String(params.id) }) })
  // @ts-expect-error The query's args have no `slug`.
  Route.define({ id: "extra", params, query: ({ params }) => Route.query(ItemById, { id: params.id, slug: "x" }) })
  // @ts-expect-error The key is the query's entry.
  Route.define({ id: "keyed", params, query: ({ params }) => Route.query(ItemById, { id: params.id }), key: () => "x" })
  Route.define({
    id: "timed",
    params,
    query: ({ params }) => Route.query(ItemById, { id: params.id }),
    // @ts-expect-error How long it is fresh is the query's staleTime.
    staleTime: "1 second",
  })
  return [data, error, services]
}

const NamedItem = Query.define("types/named-item", {
  args: { id: Schema.Number },
  success: Schema.String,
  fetch: () => Effect.succeed("item"),
})

// Keep data, errors and services identical so the delivery policy alone decides assignability.
const annotated: RouteQuery<string, never, never> = Route.query(NamedItem, { id: 1 })
export const automaticLoad = Route.define({ id: "automatic-load", query: () => annotated })
export const defaultDelivery: "auto" = annotated.delivery
// @ts-expect-error An explicit RouteQuery annotation cannot erase the client policy to allow it in load.
export const widenedQuery: RouteQuery<string, never, never> = Route.query(NamedItem, { id: 1 }, { delivery: "client" })

// An action names what it made old by the query itself: one that is not a query, or
// arguments that are not that query's, do not compile.
const itemsTag = Query.tag("items")
Route.define({
  id: "names-queries",
  load: () => Effect.void,
  actions: ({ action }) => ({
    byQuery: action({ run: () => Effect.void, invalidates: () => [NamedItem] }),
    byEntry: action({ run: () => Effect.void, invalidates: () => [Route.query(NamedItem, { id: 1 })] }),
    byTag: action({ run: () => Effect.void, invalidates: () => [itemsTag] }),
    // @ts-expect-error Plain strings are rejected in `invalidates`: use `Query.tag(...)` instead.
    plainString: action({ run: () => Effect.void, invalidates: () => ["items"] }),
    // @ts-expect-error The query's arguments have an `id`, a number: this entry does not exist.
    wrongEntry: action({ run: () => Effect.void, invalidates: () => [Route.query(NamedItem, { slug: "one" })] }),
    // @ts-expect-error A route is not what an action makes old: its query is, or its key.
    notAQuery: action({ run: () => Effect.void, invalidates: () => [readsNothing] }),
  }),
})
const untypedTags = { id: "plain-string-tag", load: { run: () => Effect.void, tags: () => ["items"] } }
// @ts-expect-error Plain strings are rejected in `tags`. Use `Query.tag(...)` instead.
Route.define(untypedTags)
Query.define("types/plain-string-tag", {
  success: Schema.String,
  // @ts-expect-error Plain strings are rejected in `tags`: use `Query.tag(...)` instead.
  tags: () => ["items"],
  fetch: () => Effect.succeed("x"),
})
const readsNothing = Route.define({ id: "reads-nothing", load: () => Effect.void })

// A layout provides services to its subtree. Siblings retain their own requirements.
class Viewer extends Context.Service<Viewer, string>()("types/Viewer") {}
const giveViewer = Layer.succeed(Viewer, "viewer")
const readsViewer = Route.define({
  id: "reads-viewer",
  load: () =>
    Effect.gen(function* () {
      return yield* Viewer
    }),
})
const guardedLayout = Route.define({ id: "guarded", load: () => Effect.void, provides: giveViewer })
const unguarded = Route.define({
  id: "alone",
  load: () =>
    Effect.gen(function* () {
      return yield* Viewer
    }),
})
const guardedTree = Route.tree([
  { path: "/guarded", layout: guardedLayout, children: [{ path: "child", route: readsViewer }] },
])
export const branchGiven: [Viewer] extends [ServicesOfTree<typeof guardedTree>] ? false : true = true
export const siblingAsks: [Viewer] extends [ServicesOf<typeof unguarded>] ? true : false = true

// Layer requirements and failures are part of the route's contract. Use
// Layer.provideMerge to compose a dependency and keep both services visible.
class Tray extends Context.Service<Tray, { readonly open: boolean }>()("types/Tray") {}
class TrayStore extends Context.Service<TrayStore, string>()("types/TrayStore") {}
class TrayDown extends Data.TaggedError("TrayDown") {}
const trayLayer = Layer.succeed(Tray, { open: false })
const trayFromStore: Layer.Layer<Tray, TrayDown, TrayStore> = Layer.effect(Tray, Effect.as(TrayStore, { open: false }))
const readsTray = Route.define({ id: "reads-tray", load: () => Effect.map(Tray, (tray) => tray.open) })
const trayLayout = Route.define({ id: "tray-layout", load: () => Effect.void, provides: trayLayer })
// A Layer written in place infers as well as a named one, and a route with none asks for nothing.
const inlineTray = Route.define({
  id: "inline-tray",
  load: () => Effect.void,
  provides: Layer.succeed(Tray, { open: false }),
})
export const inlineGives: [Tray] extends [(typeof inlineTray)["~types"]["gives"]] ? true : false = true
export const noneAsked: [unknown] extends [ServicesOf<typeof readsViewer>] ? false : true = true
const trayTree = Route.tree([{ path: "/tray", layout: trayLayout, children: [{ path: "child", route: readsTray }] }])
export const providedToChildren: [Tray] extends [ServicesOfTree<typeof trayTree>] ? false : true = true
const storedTrayLayout = Route.define({ id: "stored-tray", load: () => Effect.void, provides: trayFromStore })
const storedTrayTree = Route.tree([
  { path: "/tray", layout: storedTrayLayout, children: [{ path: "child", route: readsTray }] },
])
export const layerNeedsAsked: [TrayStore] extends [ServicesOfTree<typeof storedTrayTree>] ? true : false = true
export const layerErrorIsLayouts: [TrayDown] extends [ErrorOf<typeof storedTrayLayout>] ? true : false = true
const giveStore = Layer.succeed(TrayStore, "kept")
const guardedTrayLayout = Route.define({
  id: "guarded-tray",
  load: () => Effect.void,
  provides: trayFromStore.pipe(Layer.provideMerge(giveStore)),
})
const guardedTrayTree = Route.tree([
  { path: "/tray", layout: guardedTrayLayout, children: [{ path: "child", route: readsTray }] },
])
export const layerComposition: [TrayStore] extends [ServicesOfTree<typeof guardedTrayTree>] ? false : true = true
// The tree marks each route with what its place gives it: the layouts above it, and
// its own Layer. A layout sees its own; a page outside it, nothing; a route of no
// tree, or of a tree typed wide, nothing either.
type TrayRoutes = RoutesOfTree<typeof guardedTrayTree>
export const childGiven: [GivenAt<TrayRoutes, "reads-tray">] extends [Tray | TrayStore]
  ? [Tray | TrayStore] extends [GivenAt<TrayRoutes, "reads-tray">]
    ? true
    : false
  : false = true
export const layoutGivenItsOwn: [Tray | TrayStore] extends [GivenAt<TrayRoutes, "guarded-tray">] ? true : false = true
const outsideTree = Route.tree([
  { path: "/tray", layout: trayLayout, children: [{ path: "child", route: readsTray }] },
  { path: "/alone", route: unguarded },
])
export const outsideGivenNothing: [GivenAt<RoutesOfTree<typeof outsideTree>, "alone">] extends [never] ? true : false =
  true
export const insideGiven: [Tray] extends [GivenAt<RoutesOfTree<typeof outsideTree>, "reads-tray">] ? true : false = true
export const unmarkedGivenNothing: [GivenAt<typeof readsTray, "reads-tray">] extends [never] ? true : false = true
export const unknownIdGivenNothing: [GivenAt<TrayRoutes, "no-such-route">] extends [never] ? true : false = true
export const wideTreeGivenNothing: [GivenAt<RoutesOfTree<RouteTree>, string>] extends [never] ? true : false = true
// One id in two places: given only what both places give.
export const everyPlace: [
  GivenAt<Given<typeof readsTray, Tray> | Given<typeof readsTray, Tray | TrayStore>, "reads-tray">,
] extends [Tray]
  ? true
  : false = true
// A route given more goes where one given less is expected, never the other way.
export const moreForLess: Given<typeof readsTray, Tray> = null as unknown as Given<typeof readsTray, Tray | TrayStore>
// @ts-expect-error A route given only Tray is not one given Tray and TrayStore.
export const lessForMore: Given<typeof readsTray, Tray | TrayStore> = null as unknown as Given<typeof readsTray, Tray>
const trayPage = Route.define({ id: "tray-page", load: () => Effect.void, provides: trayLayer })
const directTray = Route.tree([{ path: "/tray", route: trayPage }])
const indexTray = Route.tree([{ path: "/tray", layout: trayLayout, index: trayPage }])
export const directProvided: [Tray] extends [GivenAt<RoutesOfTree<typeof directTray>, "tray-page">] ? true : false =
  true
export const indexProvided: [Tray] extends [GivenAt<RoutesOfTree<typeof indexTray>, "tray-page">] ? true : false = true

// A cache of the app's own: what building it fails with and needs are the platform's
// and the handler's, and its port is one an adapter outside the package implements.
import { KeyValueStore } from "effect/persistence"
import type { CacheShape } from "../../src/core/cache/Cache"
import { ServerRouter } from "../../src/server"
class KvDown extends Data.TaggedError("KvDown") {}
class Kv extends Context.Service<Kv, { readonly url: string }>()("types/Kv") {}
const failingKv: Layer.Layer<KeyValueStore.KeyValueStore, KvDown, Kv> = Layer.effect(
  KeyValueStore.KeyValueStore,
  Effect.flatMap(Kv, () => Effect.fail(new KvDown())),
)
export const ownCache: Layer.Layer<Platform | BrowserNavigation, PlatformError | KvDown, Kv> = WebRouter.platform({
  cache: Caches.storage(failingKv),
})
const handled = ServerRouter.handler(app, { cache: Caches.storage(failingKv) })
export const handlerNeeds: [Kv] extends [Effect.Services<ReturnType<typeof handled>>] ? true : false = true
type SymbolKeys = Extract<keyof CacheShape, symbol>
export const portIsPlain: [SymbolKeys] extends [never] ? true : false = true

export function startWithCache(catalog: Layer.Layer<Catalog>, kv: Layer.Layer<Kv>) {
  const cache = Caches.storage(failingKv)
  void start(app, { root: "#app", cache, provide: Layer.merge(catalog, kv) })
  // @ts-expect-error The cache requires Kv as well as the router's Catalog.
  void start(app, { root: "#app", cache, provide: catalog })
  void start(app, { root: "#app", cache: cache.pipe(Layer.provide(kv)), provide: catalog })
}

// A guard that reads a query to decide (`Query.get`) asks the app for nothing: the cache
// and the loads it reads through are the router's own, as they are for a load.
const movedItem = Route.define({
  id: "moved-item",
  guard: () => Effect.asVoid(Effect.orDie(NamedItem.get({ id: 1 }))),
  query: () => Route.query(NamedItem, { id: 1 }),
})
export const guardReadsAsksNothing: [ServicesOf<typeof movedItem>] extends [never] ? true : false = true

// A guard can consume an ancestor's services but has no installed services of its own.
class AccessDenied extends Schema.TaggedError<AccessDenied>()("AccessDenied", {}) {}
const viewerPage = Route.define({
  id: "viewer",
  guard: ({ url }) =>
    Effect.gen(function* () {
      const viewer = yield* Viewer
      yield* Effect.when(Route.redirect("/"), Effect.succeed(url.pathname === "/moved"))
      yield* Effect.when(Effect.fail(new AccessDenied()), Effect.succeed(viewer.length === 0))
    }),
})
const viewerTree = Route.tree([{ path: "/", layout: guardedLayout, index: viewerPage }])
export const guardNeedsViewer: [Viewer] extends [ServicesOf<typeof viewerPage>] ? true : false = true
export const parentFeedsGuard: [ServicesOfTree<typeof viewerTree>] extends [never] ? true : false = true
export const guardGivesNothing: [(typeof viewerPage)["~types"]["gives"]] extends [never] ? true : false = true
export const guardTypedError: ErrorOf<typeof viewerPage> = new AccessDenied()
export const guardHidesRedirect: [ErrorOf<typeof viewerPage>] extends [AccessDenied] ? true : false = true
// @ts-expect-error Guards have no branch scope.
Route.define({ id: "bad-guard", guard: ({ branchScope }) => Effect.asVoid(Effect.succeed(branchScope)) })
