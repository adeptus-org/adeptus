import { Context, Effect, Layer, Match, Option } from "effect"
import { HttpRouter } from "effect/http"
import { Session } from "@adeptus/core"
import { DocumentShell, ServerActions, ServerRouter } from "@adeptus/core/server"
import { queryRoute } from "@adeptus/core/server/http"
import * as Templates from "@adeptus/core/renderer/template"
import { app, MyProfile, profile, profileRead, rename, tree } from "./account.ts"

export interface Account {
  readonly id: string
  readonly canEdit: boolean
  readonly internalNote: string
  name: string
}
class Principal extends Context.Service<Principal, Account>()("pilot/Principal") {}

const write = ServerActions.handler(tree, [
  ServerActions.bind(
    profile,
    "rename",
    rename,
    ({ input }) =>
      Effect.gen(function* () {
        const account = yield* Principal
        if (!account.canEdit) return yield* Effect.fail("Read-only account")
        account.name = input.name
        return { name: account.name }
      }),
    { fields: ["name"], errorStatus: () => 403 },
  ),
])
const document = ServerRouter.handler(app, { scriptNonce: true })
const shell = Layer.orDie(
  DocumentShell.layer(
    '<!doctype html><html><body><div id="view"><!--router-view--></div><!--router-tail--></body></html>',
  ),
)

/** The host resolves verified credentials to its own account on every request. */
export function accountServer(authenticate: (request: Request) => Account | undefined) {
  const reads = HttpRouter.toWebHandler(queryRoute(profileRead), { disableLogger: true })
  const handler = async (request: Request): Promise<Response> =>
    Option.match(Option.fromUndefinedOr(authenticate(request)), {
      onNone: () => new Response("Sign in", { status: 401, headers: { "cache-control": "private, no-store" } }),
      onSome: (account) => {
        const profile = Context.make(MyProfile, () => Effect.succeed({ name: account.name }))
        const services = Layer.mergeAll(
          Session.fixed(account.id),
          Layer.succeed(Principal, account),
          Layer.succeedContext(profile),
          shell,
          Templates.layer,
        )
        return Match.value({ path: new URL(request.url).pathname, method: request.method }).pipe(
          Match.when({ path: "/account", method: "POST" }, () =>
            Effect.runPromise(write(request).pipe(Effect.provide(services))),
          ),
          Match.when({ path: "/account", method: "GET" }, () =>
            Effect.runPromise(document(request).pipe(Effect.provide(services))),
          ),
          Match.when({ path: "/account" }, () => new Response(null, { status: 405, headers: { allow: "GET, POST" } })),
          Match.orElse(() => reads.handler(request, profile)),
        )
      },
    })
  return { handler, dispose: reads.dispose }
}
