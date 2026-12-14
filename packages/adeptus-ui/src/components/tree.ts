import { tree, type TreeOptions } from "@ui-sdk/core/tree"
import { createParts, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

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
  make: (options: PrimitiveInit<TreeOptions>) => makePrimitive(tree, options),
  ...treeParts,
} as const

export type { TreeOptions }
