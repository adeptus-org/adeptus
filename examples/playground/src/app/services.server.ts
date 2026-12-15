import type { Effect } from "effect"
import { Layer, Option } from "effect"
import { Session } from "@adeptus/core"
import type { WebRouter } from "@adeptus/core/web"
import { ApiOrigin, ApiTransport, HoldAlice, NextScenario, ProjectApiFake } from "../playground/api.fake"
import type { app } from "./app"
import { SignedIn, userFromCookie } from "./session"

/**
 * What a request's render reads, made for that request: the API the queries read, at
 * the request's own origin (a server has no page to be relative to), and who the
 * request is for, from the demo's cookie as the client's session writes it. The render
 * carries that identity; a client of another session adopts none of it.
 */
export const servicesForRequest = (request: Request, transport: ApiTransport = (url, init) => fetch(url, init)) => {
  const user = userFromCookie(request.headers.get("cookie"))
  return ProjectApiFake.pipe(
    Layer.provide(Layer.mergeAll(NextScenario.layer, SignedIn.layerAs(user), HoldAlice.layer)),
    Layer.provide(Layer.succeed(ApiOrigin, new URL(request.url).origin)),
    Layer.provide(Layer.succeed(ApiTransport, transport)),
    Layer.merge(Session.fixed(user)),
  )
}

/** The router's state of the app: its screens typed by its routes. */
type AppState = Effect.Success<WebRouter.Of<typeof app>["state"]>

/** A project the server does not have is a 404; any other screen, the router's own status. */
export const statusForScreen = (state: AppState): Option.Option<number> =>
  Option.as(
    Option.liftPredicate(
      state.screen,
      (screen) =>
        screen._tag === "Failed" &&
        screen.error._tag === "LoadFailed" &&
        screen.error.error._tag === "ProjectFailure" &&
        screen.error.error.presentation === "destination",
    ),
    404,
  )
