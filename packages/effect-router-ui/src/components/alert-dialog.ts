import { alertDialog, type AlertDialogOptions } from "@ui-sdk/core/alert-dialog"
import { createParts, makePrimitive, type PrimitiveHandle } from "../primitive"

export type AlertDialogHandle = PrimitiveHandle<typeof alertDialog>

const alertDialogParts = createParts(alertDialog, {
  trigger: { tag: "button", defaultAttrs: { type: "button" } },
  backdrop: { tag: "div", optional: true },
  content: { tag: "div", optional: true },
  title: "h3",
  description: "p",
  close: { tag: "button", defaultAttrs: { type: "button" } },
  shortcut: "span",
})

export const AlertDialog = {
  primitive: alertDialog,
  make: (options?: AlertDialogOptions) => makePrimitive(alertDialog, options as never),
  ...alertDialogParts,
} as const

export type { AlertDialogOptions }
