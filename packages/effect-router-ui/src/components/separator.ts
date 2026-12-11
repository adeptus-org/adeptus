import { separator, type SeparatorOptions } from "@ui-sdk/core/separator"
import { createParts, makePrimitive, type PrimitiveHandle } from "../primitive"

export type SeparatorHandle = PrimitiveHandle<typeof separator>

const separatorParts = createParts(separator, {
  root: "div",
})

export const Separator = {
  primitive: separator,
  make: (options?: SeparatorOptions) => makePrimitive(separator, options as never),
  ...separatorParts,
} as const

export type { SeparatorOptions }
