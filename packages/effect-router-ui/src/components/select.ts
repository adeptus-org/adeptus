import { select, type SelectOptions } from "@ui-sdk/core/select"
import { createParts, makePrimitive, type PrimitiveHandle } from "../primitive"

export type SelectHandle = PrimitiveHandle<typeof select>

const selectParts = createParts(select, {
  root: "div",
  label: "label",
  trigger: { tag: "button", defaultAttrs: { type: "button" } },
  value: "div",
  content: { tag: "div", optional: true },
  viewport: { tag: "div", optional: true },
  item: "div",
  group: "div",
  "group-label": "div",
  separator: "hr",
  "scroll-up-arrow": "div",
  "scroll-down-arrow": "div",
  "form-input": "input",
  "value-input": "input",
})

export const Select = {
  primitive: select,
  make: (options?: SelectOptions) => makePrimitive(select, options as never),
  ...selectParts,
} as const

export type { SelectOptions }
