import { toggle, type ToggleOptions, toggleGroup, type ToggleGroupOptions } from "@ui-sdk/core/toggle"
import { createParts, makePrimitive, type PrimitiveHandle } from "../primitive"

export type ToggleHandle = PrimitiveHandle<typeof toggle>

const toggleParts = createParts(toggle, {
  root: { tag: "button", defaultAttrs: { type: "button" } },
  icon: "span",
})

export const Toggle = {
  primitive: toggle,
  make: (options?: ToggleOptions) => makePrimitive(toggle, options as never),
  ...toggleParts,
} as const

export type ToggleGroupHandle = PrimitiveHandle<typeof toggleGroup>

const toggleGroupParts = createParts(toggleGroup, {
  group: "div",
})

export const ToggleGroup = {
  primitive: toggleGroup,
  make: (options?: ToggleGroupOptions) => makePrimitive(toggleGroup, options as never),
  ...toggleGroupParts,
} as const

export type { ToggleOptions, ToggleGroupOptions }
