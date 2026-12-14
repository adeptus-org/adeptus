import { alertDialog, type AlertDialogOptions } from "@ui-sdk/core/alert-dialog"
import { createParts, heading, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

export type AlertDialogHandle = PrimitiveHandle<typeof alertDialog>

const alertDialogParts = createParts(alertDialog, {
  trigger: { tag: "button", defaultAttrs: { type: "button" } },
  backdrop: { tag: "div", optional: true },
  content: { tag: "div", optional: true },
  title: heading("h3"),
  description: "p",
  close: { tag: "button", defaultAttrs: { type: "button" } },
  shortcut: "span",
})

export const AlertDialog = {
  primitive: alertDialog,
  make: (options: PrimitiveInit<AlertDialogOptions>) => makePrimitive(alertDialog, options),
  local: (options: PrimitiveInit<AlertDialogOptions>) => localPrimitive(alertDialog, options),
  ...alertDialogParts,
} as const

export type { AlertDialogOptions }
