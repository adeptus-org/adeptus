import { passwordInput, type PasswordInputOptions } from "@ui-sdk/core/password-input"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

export type PasswordInputHandle = PrimitiveHandle<typeof passwordInput>

const passwordInputParts = createParts(passwordInput, {
  root: "div",
  control: "div",
  toggle: { tag: "button", defaultAttrs: { type: "button" } },
})

export const PasswordInput = {
  primitive: passwordInput,
  make: (options: PrimitiveInit<PasswordInputOptions>) => makePrimitive(passwordInput, options),
  local: (options: PrimitiveInit<PasswordInputOptions>) => localPrimitive(passwordInput, options),
  ...passwordInputParts,
} as const

export type { PasswordInputOptions }
