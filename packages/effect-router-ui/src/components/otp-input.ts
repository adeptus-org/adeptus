import { otpInput } from "@ui-sdk/core/otp-input"
import { createParts, makePrimitive, type PrimitiveHandle } from "../primitive"

export type OtpInputHandle = PrimitiveHandle<typeof otpInput>

const otpInputParts = createParts(otpInput, {
  root: "div",
  control: "div",
  group: "div",
  slot: "div",
  separator: "hr",
})

export const OtpInput = {
  primitive: otpInput,
  make: (options?: Parameters<typeof otpInput>[0]) => makePrimitive(otpInput, options as never),
  ...otpInputParts,
} as const
