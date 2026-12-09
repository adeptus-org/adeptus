import { Context, Effect, Layer } from "effect"
import { Session } from "effect-router"
import { DocumentShell, queryHandler, ServerActions, ServerRouter } from "effect-router/server"
import * as Templates from "effect-router/renderer/template"
import { app, MyProfile, profile, profileRead, rename, tree } from "./account.ts"

export interface Account {
  readonly id: string
  readonly canEdit: boolean
  readonly internalNote: string
  name: string
}
class Principal extends Context.Service<Principal, Account>()("pilot/Principal") {}

const read = queryHandler(profileRead)
const write = ServerActions.handler(tree, [
  ServerActions.bind(profile, "rename", rename, ({ input }) => Effect.gen(function*() {
    const account = yield* Principal
    if (!account.canEdit) return yield* Effect.fail("Read-only account")
    account.name = input.name
    return { name: account.name }
  }), { fields: ["name"], errorStatus: () => 403 }),
])
const document = ServerRouter.handler(app, { scriptNonce: true })
const shell = Layer.orDie(DocumentShell.layer('<!doctype html><html><body><div id="view"><!--router-view--></div><!--router-tail--></body></html>'))

/** The host resolves verified credentials to its own account on every request. */
export function accountServer(authenticate: (request: Request) => Account | undefined) {
  return async (request: Request): Promise<Response> => {
    const account = authenticate(request)
    if (!account) return new Response("Sign in", { status: 401, headers: { "cache-control": "private, no-store" } })
    const services = Layer.mergeAll(Session.fixed(account.id), Layer.succeed(Principal, account),
      MyProfile.toLayer(() => Effect.succeed({ name: account.name })), shell, Templates.layer)
    const path = new URL(request.url).pathname
    if (path === profileRead.path) return Effect.runPromise(read(request).pipe(Effect.provide(services)))
    if (path !== "/account") return new Response(null, { status: 404 })
    if (request.method === "POST") return Effect.runPromise(write(request).pipe(Effect.provide(services)))
    if (request.method === "GET") return Effect.runPromise(document(request).pipe(Effect.provide(services)))
    return new Response(null, { status: 405, headers: { allow: "GET, POST" } })
  }
}
