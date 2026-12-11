import { menubar, type MenubarOptions } from "@ui-sdk/core/menubar"
import { createParts, makePrimitive, type PrimitiveHandle } from "../primitive"

export type MenubarHandle = PrimitiveHandle<typeof menubar>

const menubarParts = createParts(menubar, {
  root: "div",
})

export const Menubar = {
  primitive: menubar,
  make: (options?: MenubarOptions) => makePrimitive(menubar, options as never),
  ...menubarParts,
} as const

export type { MenubarOptions }
