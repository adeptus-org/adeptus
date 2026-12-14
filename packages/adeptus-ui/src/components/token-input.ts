import { tokenInput, type TokenInputOptions } from "@ui-sdk/core/token-input"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

export type TokenInputHandle = PrimitiveHandle<typeof tokenInput>

const tokenInputParts = createParts(tokenInput, {
  root: "div",
  editor: "div",
  token: "div",
  "token-remove": { tag: "button", defaultAttrs: { type: "button" } },
  "form-input": "input",
})

export const TokenInput = {
  primitive: tokenInput,
  make: (options: PrimitiveInit<TokenInputOptions>) => makePrimitive(tokenInput, options),
  local: (options: PrimitiveInit<TokenInputOptions>) => localPrimitive(tokenInput, options),
  ...tokenInputParts,
} as const

export type { TokenInputOptions }
