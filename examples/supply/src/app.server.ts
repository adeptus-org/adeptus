import { Context, Effect, Layer, Option } from "effect"
import { Session } from "@adeptus/core"
import { Transport } from "./api/client"
import { networkSettings } from "./server/network"
import { identityOf } from "./server/shopper"
import { Preferences, SupplyConfig } from "./services"

/** Where this server reads its inventory: a deployed API, or none for its own `/api`. */
export class Inventory extends Context.Service<Inventory, { readonly origin: Option.Option<string> }>()(
  "supply/Inventory",
) {
  static readonly layer = (origin: Option.Option<string>) => Layer.succeed(Inventory, { origin })
}

/** Who reads, and through which API. The request's cookie is the shop's own, already
 * resolved by the storefront: one bag per shopper, issued before any read. */
export function shopperOf(request: Request, inventory: Option.Option<string>) {
  const own = new URL(request.url).origin
  const origin = Option.getOrElse(inventory, () => own)
  const remote = origin !== own
  const cookie = request.headers.get("cookie") ?? ""
  const { profile } = networkSettings(cookie, remote ? "real" : "fast")
  return { origin, remote, cookie, profile, identity: identityOf(cookie) }
}

/** What the browser needs to read the same inventory as this document. */
export const publicConfig = (request: Request, inventory: Option.Option<string>) => {
  const shopper = shopperOf(request, inventory)
  return SupplyConfig.encode({ session: shopper.identity, apiOrigin: shopper.origin, network: shopper.profile })
}

/** Each document and form reads as its shopper. A server knows no shopper's theme or
 * layout: every first screen is drawn the same. */
export const services = (request: Request) =>
  Layer.unwrap(
    Effect.map(Inventory, ({ origin }) => {
      const shopper = shopperOf(request, origin)
      return Layer.mergeAll(
        Session.fixed(shopper.identity),
        Layer.succeed(Transport, {
          origin: shopper.origin,
          cookie: shopper.cookie,
          ...(shopper.remote && { publicProfile: () => shopper.profile }),
        }),
        Preferences.none,
      )
    }),
  )
