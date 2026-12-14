import { toastRegion, type ToastRegionOptions as ToastOptions } from "@ui-sdk/core/toast"
import { createParts, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

export type ToastHandle = PrimitiveHandle<typeof toastRegion>

const toastRegionParts = createParts(toastRegion, {
  region: "div",
  list: "div",
  root: "div",
  title: "h3",
  description: "p",
  action: { tag: "button", defaultAttrs: { type: "button" } },
  close: { tag: "button", defaultAttrs: { type: "button" } },
  progress: { tag: "div", optional: true },
})

export const Toast = {
  primitive: toastRegion,
  make: (options: PrimitiveInit<ToastOptions>) => makePrimitive(toastRegion, options),
  ...toastRegionParts,
} as const

export type { ToastOptions }
