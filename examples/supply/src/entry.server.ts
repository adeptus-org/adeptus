import { Boolean as Bool, Effect, Layer, Match, Option } from "effect"
import { Session } from "@adeptus/core"
import * as Cache from "@adeptus/core/cache"
import * as Templates from "@adeptus/core/renderer/template"
import { DocumentShell, ServerActions, ServerRouter } from "@adeptus/core/server"
import { cartForm } from "./actions/cart"
import { request as inventory, Transport } from "./api/client"
import { app } from "./app"
import { shell as shop } from "./routes"
import { networkSettings } from "./server/network"
import { identityOf, shopperSession, withSessionCookie } from "./server/shopper"
import { Preferences, SupplyConfig } from "./services"

/** The same bindings serve document POSTs and enhanced submissions in Node and Workers. */
const cartAction = (intent: "add" | "update", method: "POST" | "PATCH") =>
  ServerActions.bind(
    shop,
    intent,
    cartForm,
    ({ input }) =>
      inventory("/api/cart", cartForm.success, {
        method,
        headers: { "content-type": "application/json" },
        body: JSON.stringify(input),
      }),
    {
      nativeRedirect: "/cart",
      errorStatus: (error) => error.status,
      fields: ["slug", "variantId", "quantity", "lineId", "sendOn"],
    },
  )

const cartActions = ServerActions.handler(app.tree, [cartAction("add", "POST"), cartAction("update", "PATCH")])

/** Only documents need a renderer and a shell. */
export async function render(request: Request, template: string, apiOrigin: string) {
  const { cookie, fresh } = shopperSession(request)
  const session = await identityOf(cookie)
  const url = new URL(request.url)
  const origin = new URL(apiOrigin).origin
  const remote = origin !== url.origin
  const { profile } = networkSettings(cookie, Bool.match(remote, { onTrue: () => "real", onFalse: () => "fast" }))
  const headers = new Headers(request.headers)
  headers.set("cookie", cookie)
  const document = new Request(url, { headers, signal: request.signal })
  const handle = ServerRouter.handler(app, {
    cache: Cache.memory,
    config: SupplyConfig.encode({ session, apiOrigin: origin, network: profile }),
    requestLayer: () =>
      Layer.mergeAll(
        Session.fixed(session),
        Templates.layer,
        Layer.succeed(Transport, { origin, cookie, ...(remote && { publicProfile: () => profile }) }),
        // A server knows no shopper's theme or layout: every first screen is drawn the same.
        Preferences.none,
      ),
    status: ({ screen }) =>
      Match.value(screen).pipe(
        Match.when({ _tag: "Failed", error: { _tag: "LoadFailed" } }, ({ error }) => Option.some(error.error.status)),
        Match.orElse(() => Option.none()),
      ),
  })
  const response = await Effect.runPromise(handle(document).pipe(Effect.provide(DocumentShell.layer(template))), {
    signal: request.signal,
  })
  return withSessionCookie(response, fresh, url)
}

export async function submit(request: Request, apiOrigin: string) {
  const { cookie, fresh } = shopperSession(request)
  const response = await Effect.runPromise(
    cartActions(request).pipe(
      Effect.provideService(Transport, { origin: apiOrigin, cookie }),
      Effect.provide(Preferences.none),
    ),
    { signal: request.signal },
  )
  return withSessionCookie(
    response,
    Option.filter(fresh, () => response.status < 400),
    new URL(request.url),
  )
}
