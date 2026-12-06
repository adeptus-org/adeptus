import { Effect, Layer } from "effect"
import { parseHTML } from "linkedom"
import { ServerRouter } from "./router/server"
import { ApiOrigin, NextScenario, ProjectApiFake } from "./demo/api.fake"
import { pages } from "./demo/pages"
import { ProjectById } from "./demo/queries"
import { routes } from "./demo/routes"
import { errorScreen, loadingScreen } from "./demo/views"

// The demo's server entry: what `server.ts` loads through Vite (ssrLoadModule) for
// each page request. The routes and pages are the client's; the DOM is linkedom's.

/** Renders a request into the page's template: the same views as the client, the
 * project read on the server through the same query, and its entry shipped with it. */
export const render = (request: Request, template: string): Promise<Response> => {
  const handle = ServerRouter.handler({
    routes,
    pages,
    template,
    // A document of linkedom's: its window has the document and the DOM's classes.
    // Provisional: see NOTES.md (linkedom) for its limits and how to swap it.
    dom: (html) => parseHTML(html),
    notFound: () => errorScreen("Página no encontrada", "Ninguna ruta coincide con esta dirección.", null),
    errorView: (props) => errorScreen("No se pudo abrir esta página", props.error.message, props.retry),
    loadingView: loadingScreen,
    // A project the server does not have is a 404; any other failure, the default 500.
    status: (state) =>
      state.screen._tag === "Failed" && state.screen.error._tag === "LoadFailed" &&
        state.screen.error.error._tag === "ProjectFailure" && state.screen.error.error.presentation === "destination"
        ? 404
        : undefined,
  })
  // The API the query reads, at the request's own origin: the server has no page to be relative to.
  const services = ProjectById.layer.pipe(
    Layer.provideMerge(ProjectApiFake),
    Layer.provide(NextScenario.layer),
    Layer.provide(Layer.succeed(ApiOrigin, new URL(request.url).origin)),
  )
  return Effect.runPromise(handle(request).pipe(Effect.provide(services)))
}
