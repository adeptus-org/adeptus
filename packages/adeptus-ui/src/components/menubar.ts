import { menubar, type MenubarOptions } from "@ui-sdk/core/menubar"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

export type MenubarHandle = PrimitiveHandle<typeof menubar>

const menubarParts = createParts(menubar, {
  root: "div",
})

export const Menubar = {
  primitive: menubar,
  make: (options: PrimitiveInit<MenubarOptions>) => makePrimitive(menubar, options),
  local: (options: PrimitiveInit<MenubarOptions>) => localPrimitive(menubar, options),
  ...menubarParts,
} as const

export type { MenubarOptions }
