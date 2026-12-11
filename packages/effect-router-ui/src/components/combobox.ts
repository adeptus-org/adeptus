import { combobox, type ComboboxOptions } from "@ui-sdk/core/combobox"
import { createParts, makePrimitive, type PrimitiveHandle } from "../primitive"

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
})

export const Combobox = {
  primitive: combobox,
  make: (options?: ComboboxOptions) => makePrimitive(combobox, options as never),
  ...comboboxParts,
} as const

export type { ComboboxOptions }
