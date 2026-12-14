import { progress, type ProgressOptions } from "@ui-sdk/core/progress"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

export type ProgressHandle = PrimitiveHandle<typeof progress>

const progressParts = createParts(progress, {
  root: "div",
  track: "div",
  indicator: "span",
  label: "label",
  value: "div",
})

export const Progress = {
  primitive: progress,
  make: (options: PrimitiveInit<ProgressOptions>) => makePrimitive(progress, options),
  local: (options: PrimitiveInit<ProgressOptions>) => localPrimitive(progress, options),
  ...progressParts,
} as const

export type { ProgressOptions }
