import { Context, Effect, Layer, Option, Stream } from "effect"
import * as Cookies from "effect/http/Cookies"
import { Route, Session } from "@adeptus/core"

/**
 * Who is signed in, as the code that decides what to show reads it. On the server it
 * is the signed session cookie, verified (see `app.server.ts`). In the browser it is
 * `tasks_user`, a readable cookie the sign-in sets beside the signed one: it only
 * chooses which screens to draw and whose cache to use. Every read and write is still
 * authorized by the server with the signed cookie, so editing this one shows nothing.
 */
export class Viewer extends Context.Service<
  Viewer,
  {
    readonly current: Effect.Effect<Option.Option<string>>
  }
>()("tasks/Viewer") {}

/** The readable cookie that names the signed-in account to the browser. */
export const viewerCookie = "tasks_user"

const named = (header: string) =>
  Option.filter(Option.fromUndefinedOr(Cookies.parseHeader(header)[viewerCookie]), (name) => name !== "")

/** The account a request or a page is for, or a redirect to the sign-in page. */
export const signedIn = Effect.flatMap(Viewer, (viewer) => viewer.current)

/** Private pages: send a visitor who is not signed in to the sign-in page. */
export const requireViewer = Effect.flatMap(
  signedIn,
  Option.match({
    onNone: () => Route.redirect("/login"),
    onSome: () => Effect.void,
  }),
)

/** The browser's view of the session: the readable cookie, read again after each
 * navigation, since signing in or out ends with one. When it names someone else, the
 * router moves to that account's cache and draws the current page again. */
export const browserSession = Layer.sync(Session.SessionIdentity, () => {
  const current = Effect.sync(() => Option.getOrElse(named(document.cookie), () => ""))
  return {
    current,
    changes: Stream.fromEventListener(navigation, "navigatesuccess").pipe(
      Stream.mapEffect(() => current),
      Stream.changes,
    ),
  }
})

export const browserViewer = Layer.succeed(Viewer, { current: Effect.sync(() => named(document.cookie)) })
