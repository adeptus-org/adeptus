import { autocomplete, type AutocompleteOptions } from "@ui-sdk/core/autocomplete"
import { createParts, makePrimitive, type PrimitiveHandle } from "../primitive"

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
  make: (options?: AutocompleteOptions) => makePrimitive(autocomplete, options as never),
  ...autocompleteParts,
} as const

export type { AutocompleteOptions }
