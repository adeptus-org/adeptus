import { Schema } from "effect"
import { FormAction } from "effect-router"
import { SupplyError } from "../api/client"
import { Cart } from "../domain/data"

const optional = Schema.optional(Schema.String)

export const cartLine = Schema.Struct({
  slug: Schema.String,
  variantId: Schema.String,
  quantity: Schema.NumberFromString,
  lineId: optional,
  recipientName: optional,
  recipientEmail: optional,
  giftMessage: optional,
  sendOn: optional,
})

export const cartForm = FormAction.define({
  input: cartLine,
  success: Cart,
  error: SupplyError,
})
