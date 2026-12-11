import { Effect, Layer, Option } from "effect"
import { Session } from "effect-router"
import { DocumentShell, ServerActions, ServerRouter } from "effect-router/server"
import { cartForm } from "./actions/cart"
import { request as inventory, Transport } from "./api/client"
import { app } from "./app"
import { shell as shop } from "./routes"
import { networkSettings, sessionCookie, supplyCookies } from "./server/network"
import { Panels, Preferences, SupplyConfig } from "./services"
import * as Templates from "effect-router/renderer/template"

export async function render(request: Request, template: string, session: string, apiOrigin?: string) {
  const storefront = new URL(request.url).origin
  const origin = apiOrigin ? new URL(apiOrigin).origin : storefront
  const remote = origin !== storefront
  const cookie = supplyCookies(request.headers.get("cookie") ?? "")
  const { profile } = networkSettings(cookie, remote ? "real" : "fast")
  const shell = DocumentShell.layer(template)
  const handle = ServerRouter.handler(app, {
    config: SupplyConfig.encode({ session, apiOrigin: origin, network: profile }),
    requestLayer: () =>
      Layer.mergeAll(
        Session.fixed(session),
        Templates.layer,
        Layer.succeed(Transport, { origin, cookie, publicProfile: remote ? () => profile : undefined }),
        // A server knows no shopper's theme or layout: every first screen is drawn the same.
        Preferences.none,
        Panels.none,
      ),
    status: ({ screen }) =>
      screen._tag === "Failed" && screen.error._tag === "LoadFailed"
        ? Option.some(screen.error.error.status)
        : Option.none(),
  })
  return Effect.runPromise(handle(request).pipe(Effect.provide(shell)), { signal: request.signal })
}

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
      redirect: "/cart",
      errorStatus: (error) => error.status,
      fields: ["slug", "variantId", "quantity", "lineId", "sendOn"],
    },
  )

const actions = ServerActions.handler(app.tree, [cartAction("add", "POST"), cartAction("update", "PATCH")])

export async function submit(request: Request, apiOrigin: string) {
  let cookie = supplyCookies(request.headers.get("cookie") ?? "")
  const fresh = sessionCookie(cookie)
  if (fresh)
    cookie = [fresh.split(";")[0], ...cookie.split("; ").filter((part) => part && !part.startsWith("sy_bag="))].join(
      "; ",
    )
  const response = await Effect.runPromise(
    actions(request).pipe(
      Effect.provideService(Transport, { origin: apiOrigin, cookie }),
      Effect.provide(Preferences.none),
    ),
    { signal: request.signal },
  )
  if (fresh && response.status < 400)
    response.headers.append("set-cookie", fresh + (new URL(request.url).protocol === "https:" ? "; Secure" : ""))
  return response
}
