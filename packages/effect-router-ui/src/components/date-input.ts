import { dateInput, type DateInputOptions } from "@ui-sdk/core/date-input"
import { createParts, makePrimitive, type PrimitiveHandle } from "../primitive"

export type DateInputHandle = PrimitiveHandle<typeof dateInput>

const dateInputParts = createParts(dateInput, {
  root: "div",
  segment: "div",
  "hidden-input": "input",
})

export const DateInput = {
  primitive: dateInput,
  make: (options?: DateInputOptions) => makePrimitive(dateInput, options as never),
  ...dateInputParts,
} as const

export type { DateInputOptions }
