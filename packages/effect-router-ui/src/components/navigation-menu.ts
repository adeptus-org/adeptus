import { navigationMenu, type NavigationMenuOptions } from "@ui-sdk/core/navigation-menu"
import { createParts, makePrimitive, type PrimitiveHandle } from "../primitive"

export type NavigationMenuHandle = PrimitiveHandle<typeof navigationMenu>

const navigationMenuParts = createParts(navigationMenu, {
  root: "div",
  list: "div",
  item: "div",
  trigger: { tag: "button", defaultAttrs: { type: "button" } },
  content: { tag: "div", optional: true },
  link: "a",
  "link-icon": "span",
  viewport: { tag: "div", optional: true },
  indicator: "span",
})

export const NavigationMenu = {
  primitive: navigationMenu,
  make: (options?: NavigationMenuOptions) => makePrimitive(navigationMenu, options as never),
  ...navigationMenuParts,
} as const

export type { NavigationMenuOptions }
