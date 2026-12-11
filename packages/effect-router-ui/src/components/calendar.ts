import { calendar, type CalendarOptions } from "@ui-sdk/core/calendar"
import { createParts, makePrimitive, type PrimitiveHandle } from "../primitive"

export type CalendarHandle = PrimitiveHandle<typeof calendar>

const calendarParts = createParts(calendar, {
  root: "div",
  heading: "h3",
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
  make: (options?: CalendarOptions) => makePrimitive(calendar, options as never),
  ...calendarParts,
} as const

export type { CalendarOptions }
