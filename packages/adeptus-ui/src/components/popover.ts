import { popover, type PopoverOptions } from "@ui-sdk/core/popover"
import { createParts, heading, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

export type PopoverHandle = PrimitiveHandle<typeof popover>

const parts = createParts(popover, {
  trigger: { tag: "button", defaultAttrs: { type: "button" } },
  viewport: { tag: "div", optional: true },
  content: { tag: "div", optional: true },
  title: heading("h3"),
  description: "p",
  close: { tag: "button", defaultAttrs: { type: "button" } },
  arrow: { tag: "span", defaultAttrs: { "aria-hidden": "true" } },
  shortcut: "kbd",
})

export const Popover = {
  primitive: popover,
  make: (options: PrimitiveInit<PopoverOptions>) => makePrimitive(popover, options),
  local: (options: PrimitiveInit<PopoverOptions>) => localPrimitive(popover, options),
  ...parts,
} as const

export type { PopoverOptions }
