import { separator, type SeparatorOptions } from "@ui-sdk/core/separator"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

export type SeparatorHandle = PrimitiveHandle<typeof separator>

const separatorParts = createParts(separator, {
  root: "div",
})

export const Separator = {
  primitive: separator,
  make: (options: PrimitiveInit<SeparatorOptions>) => makePrimitive(separator, options),
  local: (options: PrimitiveInit<SeparatorOptions>) => localPrimitive(separator, options),
  ...separatorParts,
} as const

export type { SeparatorOptions }
