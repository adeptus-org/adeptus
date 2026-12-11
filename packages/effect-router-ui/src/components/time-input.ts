import { timeInput, type TimeInputOptions } from "@ui-sdk/core/time-input"
import { createParts, makePrimitive, type PrimitiveHandle } from "../primitive"

export type TimeInputHandle = PrimitiveHandle<typeof timeInput>

const timeInputParts = createParts(timeInput, {
  root: "div",
  segment: "div",
  "hidden-input": "input",
})

export const TimeInput = {
  primitive: timeInput,
  make: (options?: TimeInputOptions) => makePrimitive(timeInput, options as never),
  ...timeInputParts,
} as const

export type { TimeInputOptions }
