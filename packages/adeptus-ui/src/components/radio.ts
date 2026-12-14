import { radioGroup, type RadioGroupOptions } from "@ui-sdk/core/radio"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

export type RadioGroupHandle = PrimitiveHandle<typeof radioGroup>

const radioGroupParts = createParts(radioGroup, {
  group: "div",
  root: { tag: "button", defaultAttrs: { type: "button" } },
  input: "input",
  indicator: "span",
})

export const RadioGroup = {
  primitive: radioGroup,
  make: (options: PrimitiveInit<RadioGroupOptions>) => makePrimitive(radioGroup, options),
  local: (options: PrimitiveInit<RadioGroupOptions>) => localPrimitive(radioGroup, options),
  ...radioGroupParts,
} as const

export type { RadioGroupOptions }
