import { label, type LabelOptions } from "@ui-sdk/core/label"
import { createParts, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

export type LabelHandle = PrimitiveHandle<typeof label>

const labelParts = createParts(label, {
  root: "label",
})

export const Label = {
  primitive: label,
  make: (options: PrimitiveInit<LabelOptions>) => makePrimitive(label, options),
  ...labelParts,
} as const

export type { LabelOptions }
