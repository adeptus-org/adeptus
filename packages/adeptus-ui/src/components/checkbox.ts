import { checkbox, type CheckboxOptions, checkboxGroup, type CheckboxGroupOptions } from "@ui-sdk/core/checkbox"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

export type CheckboxHandle = PrimitiveHandle<typeof checkbox>

const checkboxParts = createParts(checkbox, {
  root: { tag: "button", defaultAttrs: { type: "button" } },
  input: "input",
  indicator: "span",
})

export const Checkbox = {
  primitive: checkbox,
  make: (options: PrimitiveInit<CheckboxOptions>) => makePrimitive(checkbox, options),
  local: (options: PrimitiveInit<CheckboxOptions>) => localPrimitive(checkbox, options),
  ...checkboxParts,
} as const

export type CheckboxGroupHandle = PrimitiveHandle<typeof checkboxGroup>

const checkboxGroupParts = createParts(checkboxGroup, {
  group: "div",
  "group-input": "input",
})

export const CheckboxGroup = {
  primitive: checkboxGroup,
  make: (options: PrimitiveInit<CheckboxGroupOptions>) => makePrimitive(checkboxGroup, options),
  local: (options: PrimitiveInit<CheckboxGroupOptions>) => localPrimitive(checkboxGroup, options),
  ...checkboxGroupParts,
} as const

export type { CheckboxOptions, CheckboxGroupOptions }
