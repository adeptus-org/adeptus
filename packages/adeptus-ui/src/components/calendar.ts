import { calendar, type CalendarOptions } from "@ui-sdk/core/calendar"
import { createParts, heading, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

export type CalendarHandle = PrimitiveHandle<typeof calendar>

const calendarParts = createParts(calendar, {
  root: "div",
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

export const Calendar = {
  primitive: calendar,
  make: (options: PrimitiveInit<CalendarOptions>) => makePrimitive(calendar, options),
  local: (options: PrimitiveInit<CalendarOptions>) => localPrimitive(calendar, options),
  ...calendarParts,
} as const

export type { CalendarOptions }
