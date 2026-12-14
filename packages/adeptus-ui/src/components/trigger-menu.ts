import { triggerMenu, type TriggerMenuOptions } from "@ui-sdk/core/trigger-menu"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

export type TriggerMenuHandle = PrimitiveHandle<typeof triggerMenu>

const triggerMenuParts = createParts(triggerMenu, {
  input: "input",
  content: { tag: "div", optional: true },
  list: "div",
  item: "div",
  "item-icon": "span",
  group: "div",
  "group-label": "div",
  separator: "hr",
  empty: "div",
  status: "div",
  hint: "div",
})

export const TriggerMenu = {
  primitive: triggerMenu,
  make: (options: PrimitiveInit<TriggerMenuOptions>) => makePrimitive(triggerMenu, options),
  local: (options: PrimitiveInit<TriggerMenuOptions>) => localPrimitive(triggerMenu, options),
  ...triggerMenuParts,
} as const

export type { TriggerMenuOptions }
