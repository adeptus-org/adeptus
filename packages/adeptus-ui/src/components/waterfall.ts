import { waterfall, type WaterfallOptions } from "@ui-sdk/core/waterfall"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

export type WaterfallHandle = PrimitiveHandle<typeof waterfall>

const waterfallParts = createParts(waterfall, {
  root: "div",
  "header-row": "div",
  "column-header": "div",
  axis: "div",
  tick: "div",
  mark: "div",
  row: "div",
  "row-header": "div",
  indicator: "span",
  cell: "div",
  bar: "div",
})

export const Waterfall = {
  primitive: waterfall,
  make: (options: PrimitiveInit<WaterfallOptions>) => makePrimitive(waterfall, options),
  local: (options: PrimitiveInit<WaterfallOptions>) => localPrimitive(waterfall, options),
  ...waterfallParts,
} as const

export type { WaterfallOptions }
