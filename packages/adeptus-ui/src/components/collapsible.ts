import { collapsible, type CollapsibleOptions } from "@ui-sdk/core/collapsible"
import { createParts, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

export type CollapsibleHandle = PrimitiveHandle<typeof collapsible>

const collapsibleParts = createParts(collapsible, {
  root: "div",
  trigger: { tag: "button", defaultAttrs: { type: "button" } },
  panel: "div",
})

export const Collapsible = {
  primitive: collapsible,
  make: (options: PrimitiveInit<CollapsibleOptions>) => makePrimitive(collapsible, options),
  ...collapsibleParts,
} as const

export type { CollapsibleOptions }
