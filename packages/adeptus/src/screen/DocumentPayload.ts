import { Schema } from "effect"
import { ServerPayload } from "../core/ServerPayload"

/** Only a reusable HTML response needs a clock across requests. Keep this
 * transport detail out of the public payload and individual query codecs. */
export const DocumentPayload = /*#__PURE__*/ Schema.Struct({
  ...ServerPayload.fields,
  sentAt: /*#__PURE__*/ Schema.optionalKey(Schema.Finite),
})
export type DocumentPayload = typeof DocumentPayload.Type
