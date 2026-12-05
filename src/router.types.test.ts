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
