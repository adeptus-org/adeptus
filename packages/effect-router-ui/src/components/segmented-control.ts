import { segmentedControl, type SegmentedControlOptions } from "@ui-sdk/core/segmented-control"
import { createParts, makePrimitive, type PrimitiveHandle } from "../primitive"

export type SegmentedControlHandle = PrimitiveHandle<typeof segmentedControl>

const parts = createParts(segmentedControl, {
  root: "div",
  indicator: { tag: "span", defaultAttrs: { "aria-hidden": "true" } },
  item: { tag: "button", defaultAttrs: { type: "button" } },
})

export const SegmentedControl = {
  primitive: segmentedControl,
  make: <T extends string = string>(options?: SegmentedControlOptions<T>) =>
    makePrimitive<typeof segmentedControl, T>(segmentedControl, options),
  ...parts,
} as const

export type { SegmentedControlOptions }
