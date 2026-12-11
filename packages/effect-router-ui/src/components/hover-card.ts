import { hoverCard, type HoverCardOptions } from "@ui-sdk/core/hover-card"
import { createParts, makePrimitive, type PrimitiveHandle } from "../primitive"

export type HoverCardHandle = PrimitiveHandle<typeof hoverCard>

const hoverCardParts = createParts(hoverCard, {
  trigger: { tag: "button", defaultAttrs: { type: "button" } },
  content: { tag: "div", optional: true },
  arrow: { tag: "span", optional: true, defaultAttrs: { "aria-hidden": "true" } },
})

export const HoverCard = {
  primitive: hoverCard,
  make: (options?: HoverCardOptions) => makePrimitive(hoverCard, options as never),
  ...hoverCardParts,
} as const

export type { HoverCardOptions }
