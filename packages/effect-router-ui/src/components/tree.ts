import { tree, type TreeOptions } from "@ui-sdk/core/tree"
import { createParts, makePrimitive, type PrimitiveHandle } from "../primitive"

export type TreeHandle = PrimitiveHandle<typeof tree>

const treeParts = createParts(tree, {
  root: "div",
  item: "div",
  label: "label",
  indicator: "span",
  checkbox: "div",
  group: "div",
})

export const Tree = {
  primitive: tree,
  make: (options?: TreeOptions) => makePrimitive(tree, options as never),
  ...treeParts,
} as const

export type { TreeOptions }
