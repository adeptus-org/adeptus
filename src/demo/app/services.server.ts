import { Boolean as Bool, Layer } from "effect"
import { Session } from "../../router"
import type { RouterState } from "../../router"
import type { TreeOf } from "../../router/web"
import { ApiOrigin, HoldAlice, NextScenario, ProjectApiFake } from "../playground/api.fake"
import type { app } from "./app"
import { Queries } from "./services"
import { SignedIn, userFromCookie } from "./session"

/**
 * What a request's render reads, made for that request: the queries over the API at
 * the request's own origin (a server has no page to be relative to), and who the
 * request is for, from the demo's cookie as the client's session writes it. The render
 * carries that identity; a client of another session adopts none of it.
 */
export const servicesForRequest = (request: Request) => {
  const user = userFromCookie(request.headers.get("cookie"))
  return Queries.pipe(
    Layer.provideMerge(ProjectApiFake),
    Layer.provide(Layer.mergeAll(NextScenario.layer, SignedIn.layerAs(user), HoldAlice.layer)),
    Layer.provide(Layer.succeed(ApiOrigin, new URL(request.url).origin)),
    Layer.merge(Session.fixed(user)),
  )
}

/** The router's state of the app: its screens typed by its routes. */
type AppState = RouterState<TreeOf<(typeof app)["routes"]>>

/** A project the server does not have is a 404; any other screen, the router's own status. */
export const statusForScreen = (state: AppState): number | undefined =>
  Bool.match(
    state.screen._tag === "Failed" && state.screen.error._tag === "LoadFailed" &&
      state.screen.error.error._tag === "ProjectFailure" && state.screen.error.error.presentation === "destination",
    { onTrue: () => 404, onFalse: () => undefined },
  )
