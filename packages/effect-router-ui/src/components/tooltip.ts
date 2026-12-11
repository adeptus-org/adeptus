import { tooltip, type TooltipOptions } from "@ui-sdk/core/tooltip"
import { createParts, makePrimitive, type PrimitiveHandle } from "../primitive"

export type TooltipHandle = PrimitiveHandle<typeof tooltip>

const parts = createParts(tooltip, {
  trigger: { tag: "button", defaultAttrs: { type: "button" } },
  content: { tag: "div", optional: true },
})

export const Tooltip = {
  primitive: tooltip,
  make: (options?: TooltipOptions) => makePrimitive(tooltip, options),
  ...parts,
} as const

export type { TooltipOptions }
