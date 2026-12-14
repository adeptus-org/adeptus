import { meter, type MeterOptions } from "@ui-sdk/core/meter"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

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
  make: (options: PrimitiveInit<MeterOptions>) => makePrimitive(meter, options),
  local: (options: PrimitiveInit<MeterOptions>) => localPrimitive(meter, options),
  ...meterParts,
} as const

export type { MeterOptions }
