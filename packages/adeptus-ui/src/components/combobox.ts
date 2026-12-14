import { combobox, type ComboboxOptions } from "@ui-sdk/core/combobox"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

export type ComboboxHandle = PrimitiveHandle<typeof combobox>

const comboboxParts = createParts(combobox, {
  root: "div",
  label: "label",
  input: "input",
  content: { tag: "div", optional: true },
  viewport: { tag: "div", optional: true },
  header: "div",
  list: "div",
  item: "div",
  group: "div",
  "group-label": "div",
  separator: "hr",
  "form-input": "input",
  "value-input": "input",
  arrow: { tag: "span", optional: true, defaultAttrs: { "aria-hidden": "true" } },
  chips: "div",
  chip: "div",
  "chip-remove": { tag: "button", defaultAttrs: { type: "button" } },
  "chips-overflow": { tag: "span", optional: true },
  clear: { tag: "button", defaultAttrs: { type: "button" } },
  create: { tag: "div", optional: true },
  empty: { tag: "div", optional: true },
  "item-icon": "span",
  "item-indicator": { tag: "span", optional: true },
  "item-text": "span",
  "select-all": { tag: "div", optional: true },
  status: { tag: "div", optional: true },
  trigger: { tag: "button", defaultAttrs: { type: "button" } },
  value: "span",
  "value-icon": "span",
})

export const Combobox = {
  primitive: combobox,
  make: (options: PrimitiveInit<ComboboxOptions>) => makePrimitive(combobox, options),
  local: (options: PrimitiveInit<ComboboxOptions>) => localPrimitive(combobox, options),
  ...comboboxParts,
} as const

export type { ComboboxOptions }
