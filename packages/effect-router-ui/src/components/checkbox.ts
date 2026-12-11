import { checkbox, type CheckboxOptions, checkboxGroup, type CheckboxGroupOptions } from "@ui-sdk/core/checkbox"
import { createParts, makePrimitive, type PrimitiveHandle } from "../primitive"

export type CheckboxHandle = PrimitiveHandle<typeof checkbox>

const checkboxParts = createParts(checkbox, {
  root: { tag: "button", defaultAttrs: { type: "button" } },
  input: "input",
  indicator: "span",
})

export const Checkbox = {
  primitive: checkbox,
  make: (options?: CheckboxOptions) => makePrimitive(checkbox, options as never),
  ...checkboxParts,
} as const

export type CheckboxGroupHandle = PrimitiveHandle<typeof checkboxGroup>

const checkboxGroupParts = createParts(checkboxGroup, {
  group: "div",
  "group-input": "input",
})

export const CheckboxGroup = {
  primitive: checkboxGroup,
  make: (options?: CheckboxGroupOptions) => makePrimitive(checkboxGroup, options as never),
  ...checkboxGroupParts,
} as const

export type { CheckboxOptions, CheckboxGroupOptions }
