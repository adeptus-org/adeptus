import { timeline, type TimelineOptions } from "@ui-sdk/core/timeline"
import { createParts, heading, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

export type TimelineHandle = PrimitiveHandle<typeof timeline>

const timelineParts = createParts(timeline, {
  root: "div",
  item: "div",
  marker: "span",
  connector: "span",
  time: "div",
  title: heading("h3"),
  description: "p",
})

export const Timeline = {
  primitive: timeline,
  make: (options: PrimitiveInit<TimelineOptions>) => makePrimitive(timeline, options),
  local: (options: PrimitiveInit<TimelineOptions>) => localPrimitive(timeline, options),
  ...timelineParts,
} as const

export type { TimelineOptions }
