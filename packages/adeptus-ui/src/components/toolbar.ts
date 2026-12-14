import { toolbar, type ToolbarOptions } from "@ui-sdk/core/toolbar"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

export type ToolbarHandle = PrimitiveHandle<typeof toolbar>

const toolbarParts = createParts(toolbar, {
  root: "div",
  button: { tag: "button", defaultAttrs: { type: "button" } },
  link: "a",
  input: "input",
  group: "div",
  separator: "hr",
})

export const Toolbar = {
  primitive: toolbar,
  make: (options: PrimitiveInit<ToolbarOptions>) => makePrimitive(toolbar, options),
  local: (options: PrimitiveInit<ToolbarOptions>) => localPrimitive(toolbar, options),
  ...toolbarParts,
} as const

export type { ToolbarOptions }
