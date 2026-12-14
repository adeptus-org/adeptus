import { toggle, type ToggleOptions, toggleGroup, type ToggleGroupOptions } from "@ui-sdk/core/toggle"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

export type ToggleHandle = PrimitiveHandle<typeof toggle>

const toggleParts = createParts(toggle, {
  root: { tag: "button", defaultAttrs: { type: "button" } },
  icon: "span",
})

export const Toggle = {
  primitive: toggle,
  make: (options: PrimitiveInit<ToggleOptions>) => makePrimitive(toggle, options),
  local: (options: PrimitiveInit<ToggleOptions>) => localPrimitive(toggle, options),
  ...toggleParts,
} as const

export type ToggleGroupHandle = PrimitiveHandle<typeof toggleGroup>

const toggleGroupParts = createParts(toggleGroup, {
  group: "div",
})

export const ToggleGroup = {
  primitive: toggleGroup,
  make: (options: PrimitiveInit<ToggleGroupOptions>) => makePrimitive(toggleGroup, options),
  local: (options: PrimitiveInit<ToggleGroupOptions>) => localPrimitive(toggleGroup, options),
  ...toggleGroupParts,
} as const

export type { ToggleOptions, ToggleGroupOptions }
