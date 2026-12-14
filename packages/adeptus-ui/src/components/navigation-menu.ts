import { navigationMenu, type NavigationMenuOptions } from "@ui-sdk/core/navigation-menu"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

export type NavigationMenuHandle = PrimitiveHandle<typeof navigationMenu>

const navigationMenuParts = createParts(navigationMenu, {
  // A navigation landmark, or a plain element when nested in another menu's content.
  root: { tag: "nav", as: ["div"] },
  list: { tag: "ul", as: ["ol", "div"] },
  item: { tag: "li", as: ["div"] },
  trigger: { tag: "button", defaultAttrs: { type: "button" } },
  content: { tag: "div", optional: true },
  link: "a",
  "link-icon": "span",
  viewport: { tag: "div", optional: true },
  indicator: "span",
})

export const NavigationMenu = {
  primitive: navigationMenu,
  make: (options: PrimitiveInit<NavigationMenuOptions>) => makePrimitive(navigationMenu, options),
  local: (options: PrimitiveInit<NavigationMenuOptions>) => localPrimitive(navigationMenu, options),
  ...navigationMenuParts,
} as const

export type { NavigationMenuOptions }
