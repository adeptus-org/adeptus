import { Effect, Schema } from "effect"
import { Route } from "./router"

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

class NotThere extends Data.TaggedError("NotThere")<{ readonly where: "source" | "destination" }> {}
class Catalog extends Context.Service<Catalog, { readonly find: (id: ProjectId) => Effect.Effect<string, NotThere> }>()("Catalog") {}

const typed = Route.define("/typed/:id", {
  id: "typed",
  params,
  load: ({ params }) => Effect.flatMap(Catalog, (catalog) => catalog.find(params.id)),
  // The error is NotThere, not unknown.
  onLoadError: (error) => error.where,
})
export const typedError: ErrorOf<typeof typed> = new NotThere({ where: "source" })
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
    const where: "source" | "destination" = screen.error.error.where
    return [where]
  }
  return []
}
