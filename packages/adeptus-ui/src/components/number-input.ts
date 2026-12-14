import { numberInput, type NumberInputOptions } from "@ui-sdk/core/number-input"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

export type NumberInputHandle = PrimitiveHandle<typeof numberInput>

const numberInputParts = createParts(numberInput, {
  root: "div",
  group: "div",
  control: "input",
  increment: { tag: "button", defaultAttrs: { type: "button" } },
  decrement: { tag: "button", defaultAttrs: { type: "button" } },
  "scrub-area": "div",
  "scrub-area-cursor": "div",
  "hidden-input": "input",
})

export const NumberInput = {
  primitive: numberInput,
  make: (options: PrimitiveInit<NumberInputOptions>) => makePrimitive(numberInput, options),
  local: (options: PrimitiveInit<NumberInputOptions>) => localPrimitive(numberInput, options),
  ...numberInputParts,
} as const

export type { NumberInputOptions }
