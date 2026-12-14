import { ServerActions } from "@adeptus/core/server"
import { request as inventory } from "../api/client"
import { shop } from "../app"
import { cartForm } from "./cart"

/** A cart write sent to the inventory API: POST adds a line, PATCH sets its quantity.
 * Without JavaScript the bag opens as a page; with it, the drawer opens in place. */
const cartAction = (intent: "add" | "update", method: "POST" | "PATCH") =>
  ServerActions.bind(
    shop.layout,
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

export default [cartAction("add", "POST"), cartAction("update", "PATCH")]
