import { progress, type ProgressOptions } from "@ui-sdk/core/progress"
import { createParts, makePrimitive, type PrimitiveHandle } from "../primitive"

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
  make: (options?: ProgressOptions) => makePrimitive(progress, options as never),
  ...progressParts,
} as const

export type { ProgressOptions }
