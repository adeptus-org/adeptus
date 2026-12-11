import { timeline, type TimelineOptions } from "@ui-sdk/core/timeline"
import { createParts, makePrimitive, type PrimitiveHandle } from "../primitive"

export type TimelineHandle = PrimitiveHandle<typeof timeline>

const timelineParts = createParts(timeline, {
  root: "div",
  item: "div",
  marker: "span",
  connector: "span",
  time: "div",
  title: "h3",
  description: "p",
})

export const Timeline = {
  primitive: timeline,
  make: (options?: TimelineOptions) => makePrimitive(timeline, options as never),
  ...timelineParts,
} as const

export type { TimelineOptions }
