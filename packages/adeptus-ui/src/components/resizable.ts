import { resizable, type ResizableOptions } from "@ui-sdk/core/resizable"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

export type ResizableHandle = PrimitiveHandle<typeof resizable>

const resizableParts = createParts(resizable, {
  root: "div",
  panel: "div",
  handle: "div",
})

export const Resizable = {
  primitive: resizable,
  make: (options: PrimitiveInit<ResizableOptions>) => makePrimitive(resizable, options),
  local: (options: PrimitiveInit<ResizableOptions>) => localPrimitive(resizable, options),
  ...resizableParts,
} as const

export type { ResizableOptions }
