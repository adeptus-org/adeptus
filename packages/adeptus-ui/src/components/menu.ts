import { menu, type MenuOptions } from "@ui-sdk/core/menu"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

export type MenuHandle = PrimitiveHandle<typeof menu>

const menuParts = createParts(menu, {
  trigger: { tag: "button", defaultAttrs: { type: "button" } },
  content: { tag: "div", optional: true },
  viewport: { tag: "div", optional: true },
  item: "div",
  group: "div",
  "group-label": "div",
  separator: "hr",
  shortcut: "span",
  arrow: { tag: "span", optional: true, defaultAttrs: { "aria-hidden": "true" } },
  "checkbox-item": "div",
  "context-trigger": "div",
  "item-icon": "span",
  "item-indicator": { tag: "span", optional: true },
  "radio-group": "div",
  "radio-item": "div",
})

export const Menu = {
  primitive: menu,
  make: (options: PrimitiveInit<MenuOptions>) => makePrimitive(menu, options),
  local: (options: PrimitiveInit<MenuOptions>) => localPrimitive(menu, options),
  ...menuParts,
} as const

export type { MenuOptions }
