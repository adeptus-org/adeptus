import { carousel, type CarouselOptions } from "@ui-sdk/core/carousel"
import { createParts, makePrimitive, type PrimitiveHandle } from "../primitive"

export type CarouselHandle = PrimitiveHandle<typeof carousel>

const carouselParts = createParts(carousel, {
  root: "div",
  viewport: "div",
  content: "div",
  item: "div",
  previous: { tag: "button", defaultAttrs: { type: "button" } },
  next: { tag: "button", defaultAttrs: { type: "button" } },
  "indicator-group": "div",
  indicator: "span",
  "play-toggle": { tag: "button", defaultAttrs: { type: "button" } },
})

export const Carousel = {
  primitive: carousel,
  make: (options?: CarouselOptions) => makePrimitive(carousel, options as never),
  ...carouselParts,
} as const

export type { CarouselOptions }
