import { otpInput } from "@ui-sdk/core/otp-input"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

export type OtpInputHandle = PrimitiveHandle<typeof otpInput>

const otpInputParts = createParts(otpInput, {
  root: "div",
  control: "input",
  group: "div",
  slot: "div",
  separator: "hr",
})

export const OtpInput = {
  primitive: otpInput,
  make: (options: PrimitiveInit<Parameters<typeof otpInput>[0]>) => makePrimitive(otpInput, options),
  local: (options: PrimitiveInit<Parameters<typeof otpInput>[0]>) => localPrimitive(otpInput, options),
  ...otpInputParts,
} as const
