import { Effect } from "effect"
import { parseHTML } from "linkedom"
import { ServerRouter } from "../router/server"
import { app } from "./app/app"
import { servicesForRequest, statusForScreen } from "./app/services.server"

// The demo's server entry: what `playground/ssr.ts` loads through Vite (ssrLoadModule)
// for each page request. The app is the client's; the DOM is linkedom's.

/** Renders a request into the page's template: the same views as the client, the
 * project read on the server through the same query, and its entry shipped with it. */
export function render(request: Request, template: string): Promise<Response> {
  const handle = ServerRouter.handler(app, {
    template,
    // A document of linkedom's: its window has the document and the DOM's classes.
    // Provisional: see NOTES.md (linkedom) for its limits and how to swap it.
    dom: parseHTML,
    requestLayer: servicesForRequest,
    status: statusForScreen,
  })
  return Effect.runPromise(handle(request))
}
