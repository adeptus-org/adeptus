import { resizable, type ResizableOptions } from "@ui-sdk/core/resizable"
import { createParts, makePrimitive, type PrimitiveHandle } from "../primitive"

export type ResizableHandle = PrimitiveHandle<typeof resizable>

const resizableParts = createParts(resizable, {
  root: "div",
  panel: "div",
  handle: "div",
})

export const Resizable = {
  primitive: resizable,
  make: (options?: ResizableOptions) => makePrimitive(resizable, options),
  ...resizableParts,
} as const

export type { ResizableOptions }
