import { Schema } from "effect"

/** A domain failure may choose a client or server error. Each adapter owns its fallback. */
export const errorStatus = Schema.decodeUnknownOption(Schema.Int.check(Schema.isBetween({ minimum: 400, maximum: 599 })))
