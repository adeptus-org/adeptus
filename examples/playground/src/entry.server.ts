import { Effect, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Store } from "effect-router/advanced"
import { DocumentShell, ServerActions, ServerRouter } from "effect-router/server"
import type { ApiTransport } from "./playground/api.fake"
import { app } from "./app/app"
import { ProjectApi } from "./app/api"
import { projectEdit, renameForm } from "./app/projects/routes"
import { servicesForRequest, statusForScreen } from "./app/services.server"

// The demo's server entry: what the Vite development server loads
// for each page request. The client uses the same templates.

/** Renders a request into the page's template: the same views as the client, the
 * project read on the server through the same query, and its entry shipped with it.
 * The demo shows the cache's protocol, so each request keeps what it reads in a
 * memory cache of its own (a router keeps nothing by default). */
export function render(request: Request, template: string, transport?: ApiTransport): Promise<Response> {
  const handle = ServerRouter.handler(app, {
    cache: Store.memory.pipe(Layer.provide(KeyValueStore.layerMemory)),
    requestLayer: request => servicesForRequest(request, transport),
    status: statusForScreen,
  })
  return Effect.runPromise(handle(request).pipe(Effect.provide(DocumentShell.layer(template))))
}

const projectActions = ServerActions.handler(app.tree, [
  ServerActions.bind(projectEdit, "rename", renameForm, ({ params, input }) =>
    Effect.flatMap(ProjectApi, api => api.rename(params.id, input.title)), { fields: ["title"] }),
])

export const handleRequest = (request: Request) => submit(request)

export function submit(request: Request, transport?: ApiTransport): Promise<Response> | undefined {
  if (request.method !== "POST") return undefined
  return Effect.runPromise(projectActions(request).pipe(Effect.provide(servicesForRequest(request, transport))), { signal: request.signal })
}
