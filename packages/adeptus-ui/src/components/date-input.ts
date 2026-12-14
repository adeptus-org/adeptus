import { dateInput, type DateInputOptions } from "@ui-sdk/core/date-input"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

export type DateInputHandle = PrimitiveHandle<typeof dateInput>

const dateInputParts = createParts(dateInput, {
  root: "div",
  segment: "div",
  "hidden-input": "input",
})

export const DateInput = {
  primitive: dateInput,
  make: (options: PrimitiveInit<DateInputOptions>) => makePrimitive(dateInput, options),
  local: (options: PrimitiveInit<DateInputOptions>) => localPrimitive(dateInput, options),
  ...dateInputParts,
} as const

export type { DateInputOptions }
