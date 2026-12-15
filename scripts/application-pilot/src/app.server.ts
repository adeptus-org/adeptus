import { Effect, Layer } from "effect"
import { Session } from "@adeptus/core"
import { Identity, MyNotes } from "./app"
import { Account, decode, list } from "./store.server"

export { dispose } from "./store.server"

// The test supplies two opaque session cookies. Only a public account ID goes into the document.
const accounts = new Map<string, string>()
if (process.env.SESSION_A) accounts.set("sid=" + process.env.SESSION_A, "alice")
if (process.env.SESSION_B) accounts.set("sid=" + process.env.SESSION_B, "bob")
const account = (request: Request) => accounts.get(request.headers.get("cookie") ?? "") ?? ""

export const services = (request: Request) => {
  const user = account(request)
  return Layer.mergeAll(
    Session.fixed(user),
    Layer.succeed(Account, user),
    MyNotes.toLayer(() => (user ? Effect.succeed(decode(list.all(user))) : Effect.fail("Sign in"))),
  )
}

export const options = {
  config: (request: Request) => Identity.encode(account(request)),
  queryStatus: () => 401,
}
