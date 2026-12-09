import { Effect, Layer, Option } from "effect"
import { Session } from "effect-router"
import { DocumentShell, ServerRouter } from "effect-router/server"
import { app } from "./app"
import { Transport } from "./routes"
import { networkSettings, supplyCookies } from "./network"

export async function render(request: Request, template: string, session: string, apiOrigin?: string) {
  const storefront = new URL(request.url).origin
  const origin = apiOrigin ? new URL(apiOrigin).origin : storefront
  const remote = origin !== storefront
  const cookie = supplyCookies(request.headers.get("cookie") ?? "")
  const { profile } = networkSettings(cookie, remote ? "real" : "fast")
  const shell = DocumentShell.layer(template.replace("__SUPPLY_SESSION__", session)
    .replace("__SUPPLY_API_ORIGIN__", origin)
    .replace("__SUPPLY_NETWORK__", profile))
  const handle = ServerRouter.handler(app, {
    requestLayer: () => Layer.merge(
      Session.fixed(session),
      Layer.succeed(Transport, { origin, cookie, documentRequest: true,
        publicProfile: remote ? () => profile : undefined }),
    ),
    status: ({ screen }) => {
      if (screen._tag === "Failed" && screen.error._tag === "LoadFailed") return Option.some(screen.error.error.status)
      if (screen._tag === "Ready" && (screen.routeId === "collection" || screen.routeId === "category")) {
        const facets = screen.routeId === "collection" ? screen.data.collections : screen.data.categories
        return Option.some(facets.some(facet => facet.slug === screen.params.slug) ? 200 : 404)
      }
      return Option.none()
    },
  })
  return Effect.runPromise(handle(request).pipe(Effect.provide(shell)), { signal: request.signal })
}
