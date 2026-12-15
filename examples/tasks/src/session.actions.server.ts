import { Effect } from "effect"
import { ResponseHeaders, ServerActions, SignedSession } from "@adeptus/core/server"
import { login, workspace } from "./app"
import { Accounts } from "./store.server"
import { viewerCookie } from "./viewer"

// Signing in sets two cookies: the signed, HttpOnly session the server trusts, and a
// readable one that names the account to the browser (see `viewer.ts`).

const maxAge = "7 days"

export default [
  ...ServerActions.forPage(
    login,
    {
      signIn: ({ input, request }) =>
        Effect.gen(function* () {
          const user = yield* Effect.flatMap(Accounts, (accounts) => accounts.check(input.name, input.password))
          const session = yield* SignedSession
          const headers = yield* ResponseHeaders
          yield* Effect.orDie(session.signIn(user))
          yield* Effect.orDie(
            headers.setCookie(viewerCookie, user, {
              path: "/",
              sameSite: "lax",
              maxAge,
              secure: new URL(request.url).protocol === "https:",
            }),
          )
          return user
        }),
    },
    { signIn: { redirect: "/tasks", fields: ["name"] } },
  ),
  ...ServerActions.forPage(
    workspace.layout,
    {
      signOut: () =>
        Effect.gen(function* () {
          const session = yield* SignedSession
          const headers = yield* ResponseHeaders
          yield* Effect.orDie(session.signOut)
          yield* Effect.orDie(headers.expireCookie(viewerCookie, { path: "/" }))
          return true
        }),
    },
    { signOut: { redirect: "/login" } },
  ),
]
