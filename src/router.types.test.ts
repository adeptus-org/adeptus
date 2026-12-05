import { Effect, Schema } from "effect"
import { Route } from "./router"
import { Views } from "./router/web"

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
  const loaded: Effect.Effect<ProjectId, unknown> = project.load({ params: { id: validatedId }, url, signal })
  // @ts-expect-error Manually invoking the loader has the same input contract as building a link.
  project.load({ params: { id: unvalidatedId }, url, signal })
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

// Resources, visit and views take their types from the route.
import type { ResourcesOf, RouterService, VisitTypeOf } from "./router"

const withExtras = Route.define("/extras/:id", {
  id: "extras",
  params,
  load: ({ params }) => Effect.succeed({ title: String(params.id) }),
  resources: ({ data }) => ({ length: Effect.succeed(data.title.length), owner: Effect.fail(new NotThere({ where: "destination" })) }),
  visit: Schema.Struct({ tab: Schema.Literals(["a", "b"]) }),
})

// The web views of a route are typed by it too, in the table that holds them.
export const extrasViews = Views.make<typeof withExtras>({
  extras: {
    view: { ready: (props) => {
      const title: string = props.data.title
      const tab: "a" | "b" | undefined = props.visit?.tab
      // @ts-expect-error The visit is decoded with its schema: "c" is not a tab.
      props.setVisit({ tab: "c" })
      if (props.resources.length._tag === "Ready") {
        const length: number = props.resources.length.value
        return document.createTextNode(`${title} ${tab} ${length}`)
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
export const extrasVisit: VisitTypeOf<typeof withExtras> = { tab: "a" }
export const extrasResources: ResourcesOf<typeof withExtras>["length"]["_tag"] = "Loading"

export function writeVisit(router: RouterService<typeof withExtras | typeof page>) {
  router.setVisit(withExtras, { tab: "b" })
  // @ts-expect-error The page route has no visit schema.
  router.setVisit(page, { tab: "b" })
}

// persist: the schemas must describe the loader's data and the resources' values.
Route.define("/persisted/:id", {
  id: "persisted",
  params,
  load: ({ params }) => Effect.succeed({ title: String(params.id) }),
  resources: () => ({ count: Effect.succeed(1) }),
  persist: { data: Schema.Struct({ title: Schema.String }), resources: { count: Schema.Number } },
})
// @ts-expect-error The schema says a number where the loader gives { title }.
Route.define("/persisted/:id", {
  id: "persisted-wrong",
  params,
  load: ({ params }) => Effect.succeed({ title: String(params.id) }),
  resources: () => ({ count: Effect.succeed(1) }),
  persist: { data: Schema.Number },
})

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
