import { Effect } from "effect"
import { ServerRouter } from "../router/server"
import { app } from "./app/app"
import { servicesForRequest, statusForScreen } from "./app/services.server"

// The demo's server entry: what `playground/ssr.ts` loads through Vite (ssrLoadModule)
// for each page request. The client uses the same templates.

/** Renders a request into the page's template: the same views as the client, the
 * project read on the server through the same query, and its entry shipped with it. */
export function render(request: Request, template: string): Promise<Response> {
  const handle = ServerRouter.handler(app, {
    template,
    requestLayer: servicesForRequest,
    status: statusForScreen,
  })
  return Effect.runPromise(handle(request))
}
