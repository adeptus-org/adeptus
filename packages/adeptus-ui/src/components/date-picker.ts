import { datePicker, type DatePickerOptions } from "@ui-sdk/core/date-picker"
import { createParts, heading, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

export type DatePickerHandle = PrimitiveHandle<typeof datePicker>

const datePickerParts = createParts(datePicker, {
  root: "div",
  input: "input",
  "hidden-input": "input",
  trigger: { tag: "button", defaultAttrs: { type: "button" } },
  content: { tag: "div", optional: true },
  viewport: { tag: "div", optional: true },
  hint: "div",
  clear: { tag: "button", defaultAttrs: { type: "button" } },
  preset: { tag: "button", defaultAttrs: { type: "button" } },
  heading: heading("h3"),
  previous: { tag: "button", defaultAttrs: { type: "button" } },
  next: { tag: "button", defaultAttrs: { type: "button" } },
  "month-select": "select",
  "year-select": "select",
  grid: "div",
  weekdays: "div",
  weekday: "div",
  week: "div",
  day: { tag: "button", defaultAttrs: { type: "button" } },
})

export const DatePicker = {
  primitive: datePicker,
  make: (options: PrimitiveInit<DatePickerOptions>) => makePrimitive(datePicker, options),
  local: (options: PrimitiveInit<DatePickerOptions>) => localPrimitive(datePicker, options),
  ...datePickerParts,
} as const

export type { DatePickerOptions }
