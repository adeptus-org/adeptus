import { tooltip, type TooltipOptions } from "@ui-sdk/core/tooltip"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

export type TooltipHandle = PrimitiveHandle<typeof tooltip>

const parts = createParts(tooltip, {
  trigger: { tag: "button", defaultAttrs: { type: "button" } },
  content: { tag: "div", optional: true },
  arrow: { tag: "span", optional: true, defaultAttrs: { "aria-hidden": "true" } },
  shortcut: "kbd",
})

export const Tooltip = {
  primitive: tooltip,
  make: (options: PrimitiveInit<TooltipOptions>) => makePrimitive(tooltip, options),
  local: (options: PrimitiveInit<TooltipOptions>) => localPrimitive(tooltip, options),
  ...parts,
} as const

export type { TooltipOptions }
