import { label, type LabelOptions } from "@ui-sdk/core/label"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

export type LabelHandle = PrimitiveHandle<typeof label>

const labelParts = createParts(label, {
  root: "label",
})

export const Label = {
  primitive: label,
  make: (options: PrimitiveInit<LabelOptions>) => makePrimitive(label, options),
  local: (options: PrimitiveInit<LabelOptions>) => localPrimitive(label, options),
  ...labelParts,
} as const

export type { LabelOptions }
