import { popover, type PopoverOptions } from "@ui-sdk/core/popover"
import { createParts, makePrimitive, type PrimitiveHandle } from "../primitive"

export type PopoverHandle = PrimitiveHandle<typeof popover>

const parts = createParts(popover, {
  trigger: { tag: "button", defaultAttrs: { type: "button" } },
  viewport: { tag: "div", optional: true },
  content: { tag: "div", optional: true },
  title: "h3",
  description: "p",
  close: { tag: "button", defaultAttrs: { type: "button" } },
  arrow: { tag: "span", defaultAttrs: { "aria-hidden": "true" } },
})

export const Popover = {
  primitive: popover,
  make: (options?: PopoverOptions) => makePrimitive(popover, options),
  ...parts,
} as const

export type { PopoverOptions }
