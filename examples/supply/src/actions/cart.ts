import { Schema } from "effect"
import { FormAction } from "@adeptus/core"
import { SupplyError } from "../api/client"
import { Cart, CartChange } from "../domain/data"

// Only an explicit zero removes a line. An empty form field must never become zero.
const cartLine = CartChange.mapFields((fields) => ({
  ...fields,
  quantity: Schema.String.check(Schema.isPattern(/^\d+$/)).pipe(
    Schema.decodeTo(Schema.NumberFromString),
    Schema.decodeTo(fields.quantity),
  ),
}))

const answering = (status: number) =>
  SupplyError.check(Schema.makeFilter((error) => error.status === status)).annotate({ httpApiStatus: status })

/** A cart change the inventory refused answers with the inventory's own status: a
 * change it cannot read 400, a line it no longer has 404, more than its stock 409, the
 * inventory out of reach 503. Anything else is a bad gateway. */
const CartRefusal = Schema.Union([
  answering(400),
  answering(404),
  answering(409),
  answering(503),
  SupplyError.annotate({ httpApiStatus: 502 }),
])

export const cartForm = FormAction.define({
  input: cartLine,
  success: Cart,
  error: CartRefusal,
})
