import { scrollArea, type ScrollAreaOptions } from "@ui-sdk/core/scroll-area"
import { createParts, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

export type ScrollAreaHandle = PrimitiveHandle<typeof scrollArea>

const scrollAreaParts = createParts(scrollArea, {
  root: "div",
  viewport: "div",
  content: "div",
  scrollbar: "div",
  thumb: "span",
  corner: "div",
  "scroll-to-end": { tag: "button", defaultAttrs: { type: "button" } },
})

export const ScrollArea = {
  primitive: scrollArea,
  make: (options: PrimitiveInit<ScrollAreaOptions>) => makePrimitive(scrollArea, options),
  ...scrollAreaParts,
} as const

export type { ScrollAreaOptions }
