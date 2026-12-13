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

export const cartForm = FormAction.define({
  input: cartLine,
  success: Cart,
  error: SupplyError,
})
