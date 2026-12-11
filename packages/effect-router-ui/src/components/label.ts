import { label, type LabelOptions } from "@ui-sdk/core/label"
import { createParts, makePrimitive, type PrimitiveHandle } from "../primitive"

export type LabelHandle = PrimitiveHandle<typeof label>

const labelParts = createParts(label, {
  root: "label",
})

export const Label = {
  primitive: label,
  make: (options?: LabelOptions) => makePrimitive(label, options as never),
  ...labelParts,
} as const

export type { LabelOptions }
