import { segmentedControl, type SegmentedControlOptions } from "@ui-sdk/core/segmented-control"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

export type SegmentedControlHandle<T extends string = string> = PrimitiveHandle<typeof segmentedControl, T>

const parts = createParts(segmentedControl, {
  root: "div",
  indicator: { tag: "span", defaultAttrs: { "aria-hidden": "true" } },
  item: { tag: "button", defaultAttrs: { type: "button" } },
  input: "input",
})

export const SegmentedControl = {
  primitive: segmentedControl,
  make: <T extends string = string>(options: PrimitiveInit<SegmentedControlOptions<T>>) =>
    makePrimitive<typeof segmentedControl, T>(segmentedControl, options),
  /** Allocate once in Page.component state and render with value + onValueChange. */
  local: <T extends string>(options: PrimitiveInit<SegmentedControlOptions<T>> & { readonly value: T }) =>
    localPrimitive<typeof segmentedControl, T>(segmentedControl, options),
  ...parts,
} as const

export type { SegmentedControlOptions }
