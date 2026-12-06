import { Effect, Layer, Option, Schema } from "effect"
import { parseHTML } from "linkedom"
import { Session } from "./router"
import { ServerRouter } from "./router/server"
import { ApiOrigin, DemoUser, HoldAlice, NextScenario, ProjectApiFake, SignedIn } from "./demo/api.fake"
import { pages } from "./demo/pages"
import { QueriesLive } from "./demo/queries"
import { routes } from "./demo/routes"
import { dom } from "./demo/views"

// The demo's server entry: what `server.ts` loads through Vite (ssrLoadModule) for
// each page request. The routes and pages are the client's; the DOM is linkedom's.

/** Renders a request into the page's template: the same views as the client, the
 * project read on the server through the same query, and its entry shipped with it. */
export const render = (request: Request, template: string): Promise<Response> => {
  const handle = ServerRouter.handler({
    requestLayer: services,
    routes,
    pages,
    template,
    // A document of linkedom's: its window has the document and the DOM's classes.
    // Provisional: see NOTES.md (linkedom) for its limits and how to swap it.
    dom: (html) => parseHTML(html),
    notFound: (props) => dom(props.document).errorScreen("Página no encontrada", "Ninguna ruta coincide con esta dirección.", null),
    errorView: (props) => dom(props.document).errorScreen("No se pudo abrir esta página", props.error.message, props.retry),
    loadingView: (props) => dom(props.document).loadingScreen(),
    // A project the server does not have is a 404; any other failure, the default 500.
    status: (state) =>
      state.screen._tag === "Failed" && state.screen.error._tag === "LoadFailed" &&
        state.screen.error.error._tag === "ProjectFailure" && state.screen.error.error.presentation === "destination"
        ? 404
        : undefined,
  })
  return Effect.runPromise(handle(request))
}

const services = (request: Request) => {
  // The API the query reads, at the request's own origin: the server has no page to be relative to.
  // Who the request is for: the demo's cookie, as the client's session writes it. The
  // render carries that identity; a client of another session adopts none of it.
  const cookie = request.headers.get("cookie")?.match(/(?:^|; )demo-user=(\w+)/)?.[1]
  const user = Option.getOrElse(Schema.decodeUnknownOption(DemoUser)(cookie), () => "alice" as const)
  return QueriesLive.pipe(
    Layer.provideMerge(ProjectApiFake),
    Layer.provide(Layer.mergeAll(NextScenario.layer, SignedIn.layerAs(user), HoldAlice.layer)),
    Layer.provide(Layer.succeed(ApiOrigin, new URL(request.url).origin)),
    Layer.merge(Session.fixed(user)),
  )
}
