import { Schema } from "effect"

/** A domain failure may choose a client or server error. Each adapter owns its fallback. */
export const errorStatus = /*#__PURE__*/ Schema.decodeUnknownOption(
  /*#__PURE__*/ Schema.Int.check(/*#__PURE__*/ Schema.isBetween({ minimum: 400, maximum: 599 })),
)
