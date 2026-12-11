import { scrollArea, type ScrollAreaOptions } from "@ui-sdk/core/scroll-area"
import { createParts, makePrimitive, type PrimitiveHandle } from "../primitive"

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
  make: (options?: ScrollAreaOptions) => makePrimitive(scrollArea, options as never),
  ...scrollAreaParts,
} as const

export type { ScrollAreaOptions }
