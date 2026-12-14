import { drawer, type DrawerOptions } from "@ui-sdk/core/drawer"
import { createParts, heading, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

export type DrawerHandle = PrimitiveHandle<typeof drawer>

const drawerParts = createParts(drawer, {
  trigger: { tag: "button", defaultAttrs: { type: "button" } },
  title: heading("h3"),
  description: "p",
  close: { tag: "button", defaultAttrs: { type: "button" } },
  shortcut: "span",
  backdrop: { tag: "div", optional: true },
  viewport: { tag: "div", optional: true },
  content: { tag: "div", optional: true },
  handle: "div",
  outlet: "div",
})

export const Drawer = {
  primitive: drawer,
  make: (options: PrimitiveInit<DrawerOptions>) => makePrimitive(drawer, options),
  local: (options: PrimitiveInit<DrawerOptions>) => localPrimitive(drawer, options),
  ...drawerParts,
} as const

export type { DrawerOptions }
