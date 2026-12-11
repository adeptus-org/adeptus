import { menu, type MenuOptions } from "@ui-sdk/core/menu"
import { createParts, makePrimitive, type PrimitiveHandle } from "../primitive"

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
})

export const Menu = {
  primitive: menu,
  make: (options?: MenuOptions) => makePrimitive(menu, options as never),
  ...menuParts,
} as const

export type { MenuOptions }
