import { dialog, type DialogOptions } from "@ui-sdk/core/dialog"
import { createParts, heading, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

export type DialogHandle = PrimitiveHandle<typeof dialog>

const parts = createParts(dialog, {
  trigger: { tag: "button", defaultAttrs: { type: "button" } },
  backdrop: { tag: "div", optional: true },
  viewport: { tag: "div", optional: true },
  content: { tag: "div", optional: true },
  title: heading("h2"),
  description: "p",
  close: { tag: "button", defaultAttrs: { type: "button" } },
  shortcut: "kbd",
})

export const Dialog = {
  primitive: dialog,
  make: (options: PrimitiveInit<DialogOptions>) => makePrimitive(dialog, options),
  local: (options: PrimitiveInit<DialogOptions>) => localPrimitive(dialog, options),
  ...parts,
} as const

export type { DialogOptions }
