import { Effect, Layer } from "effect"
import { Session } from "../src/router"
import { ServerRouter } from "../src/router/server"
import { app } from "./app"
import { Transport } from "./routes"

export async function render(request: Request, template: string, session: string) {
  const handle = ServerRouter.handler(app, {
    template: template.replace("__SUPPLY_SESSION__", session),
    requestLayer: () => Layer.merge(
      Session.fixed(session),
      Layer.succeed(Transport, { origin: new URL(request.url).origin, documentRequest: true, cookie: request.headers.get("cookie") ?? "" }),
    ),
    status: ({ screen }) => {
      if (screen._tag === "Failed" && screen.error._tag === "LoadFailed") return screen.error.error.status
      if (screen._tag === "Ready" && (screen.routeId === "collection" || screen.routeId === "category")) {
        const facets = screen.routeId === "collection" ? screen.data.collections : screen.data.categories
        return facets.some(facet => facet.slug === screen.params.slug) ? 200 : 404
      }
    },
  })
  return Effect.runPromise(handle(request), { signal: request.signal })
}
