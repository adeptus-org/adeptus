import { autocomplete, type AutocompleteOptions } from "@ui-sdk/core/autocomplete"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

export type AutocompleteHandle = PrimitiveHandle<typeof autocomplete>

const autocompleteParts = createParts(autocomplete, {
  label: "label",
  input: "input",
  trigger: { tag: "button", defaultAttrs: { type: "button" } },
  clear: { tag: "button", defaultAttrs: { type: "button" } },
  content: { tag: "div", optional: true },
  viewport: { tag: "div", optional: true },
  header: "div",
  list: "div",
  item: "div",
  "item-text": "div",
  "item-icon": "span",
  group: "div",
  "group-label": "div",
  separator: "hr",
  empty: "div",
  status: "div",
  arrow: { tag: "span", optional: true, defaultAttrs: { "aria-hidden": "true" } },
})

export const Autocomplete = {
  primitive: autocomplete,
  make: (options: PrimitiveInit<AutocompleteOptions>) => makePrimitive(autocomplete, options),
  local: (options: PrimitiveInit<AutocompleteOptions>) => localPrimitive(autocomplete, options),
  ...autocompleteParts,
} as const

export type { AutocompleteOptions }
