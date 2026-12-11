import { passwordInput, type PasswordInputOptions } from "@ui-sdk/core/password-input"
import { createParts, makePrimitive, type PrimitiveHandle } from "../primitive"

export type PasswordInputHandle = PrimitiveHandle<typeof passwordInput>

const passwordInputParts = createParts(passwordInput, {
  root: "div",
  control: "div",
  toggle: { tag: "button", defaultAttrs: { type: "button" } },
})

export const PasswordInput = {
  primitive: passwordInput,
  make: (options?: PasswordInputOptions) => makePrimitive(passwordInput, options as never),
  ...passwordInputParts,
} as const

export type { PasswordInputOptions }
