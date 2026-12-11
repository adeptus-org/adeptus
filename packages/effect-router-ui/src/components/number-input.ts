import { numberInput, type NumberInputOptions } from "@ui-sdk/core/number-input"
import { createParts, makePrimitive, type PrimitiveHandle } from "../primitive"

export type NumberInputHandle = PrimitiveHandle<typeof numberInput>

const numberInputParts = createParts(numberInput, {
  root: "div",
  group: "div",
  control: "div",
  increment: { tag: "button", defaultAttrs: { type: "button" } },
  decrement: { tag: "button", defaultAttrs: { type: "button" } },
  "scrub-area": "div",
  "scrub-area-cursor": "div",
  "hidden-input": "input",
})

export const NumberInput = {
  primitive: numberInput,
  make: (options?: NumberInputOptions) => makePrimitive(numberInput, options as never),
  ...numberInputParts,
} as const

export type { NumberInputOptions }
