import { Effect } from "effect"
import { DocumentShell, ServerActions, ServerRouter } from "effect-router/server"
import { app } from "./app/app"
import { ProjectApi } from "./app/api"
import { projectEdit, renameForm } from "./app/projects/routes"
import { servicesForRequest, statusForScreen } from "./app/services.server"

// The demo's server entry: what the Vite development server loads
// for each page request. The client uses the same templates.

/** Renders a request into the page's template: the same views as the client, the
 * project read on the server through the same query, and its entry shipped with it. */
export function render(request: Request, template: string): Promise<Response> {
  const handle = ServerRouter.handler(app, {
    requestLayer: servicesForRequest,
    status: statusForScreen,
  })
  return Effect.runPromise(handle(request).pipe(Effect.provide(DocumentShell.layer(template))))
}

const projectActions = ServerActions.handler(app.tree, [
  ServerActions.bind(projectEdit, "rename", renameForm, ({ params, input }) =>
    Effect.flatMap(ProjectApi, api => api.rename(params.id, input.title)), { fields: ["title"] }),
])

export function handleRequest(request: Request): Promise<Response> | undefined {
  if (request.method !== "POST") return undefined
  return Effect.runPromise(projectActions(request).pipe(Effect.provide(servicesForRequest(request))), { signal: request.signal })
}
