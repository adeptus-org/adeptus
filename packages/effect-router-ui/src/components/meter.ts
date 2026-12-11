import { meter, type MeterOptions } from "@ui-sdk/core/meter"
import { createParts, makePrimitive, type PrimitiveHandle } from "../primitive"

export type MeterHandle = PrimitiveHandle<typeof meter>

const meterParts = createParts(meter, {
  root: "div",
  track: "div",
  indicator: "span",
  label: "label",
  value: "div",
})

export const Meter = {
  primitive: meter,
  make: (options?: MeterOptions) => makePrimitive(meter, options as never),
  ...meterParts,
} as const

export type { MeterOptions }
