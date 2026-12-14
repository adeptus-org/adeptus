import { listbox, type ListboxOptions } from "@ui-sdk/core/listbox"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

export type ListboxHandle = PrimitiveHandle<typeof listbox>

const listboxParts = createParts(listbox, {
  root: "div",
  item: "div",
  "item-indicator": "div",
  "item-icon": "span",
  group: "div",
  "group-label": "div",
  separator: "hr",
  "form-input": "input",
  "value-input": "input",
})

export const Listbox = {
  primitive: listbox,
  make: (options: PrimitiveInit<ListboxOptions>) => makePrimitive(listbox, options),
  local: (options: PrimitiveInit<ListboxOptions>) => localPrimitive(listbox, options),
  ...listboxParts,
} as const

export type { ListboxOptions }
