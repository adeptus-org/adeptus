import { toolbar, type ToolbarOptions } from "@ui-sdk/core/toolbar"
import { createParts, makePrimitive, type PrimitiveHandle } from "../primitive"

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
  make: (options?: ToolbarOptions) => makePrimitive(toolbar, options as never),
  ...toolbarParts,
} as const

export type { ToolbarOptions }
