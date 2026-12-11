import { field, type FieldOptions, fieldGroup, fieldSet, type FieldSetOptions } from "@ui-sdk/core/field"
import { createParts, makePrimitive, type PrimitiveHandle } from "../primitive"

export type FieldHandle = PrimitiveHandle<typeof field>

const fieldParts = createParts(field, {
  root: "div",
  label: "label",
  description: "p",
  error: "div",
  control: "div",
})

export const Field = {
  primitive: field,
  make: (options?: FieldOptions) => makePrimitive(field, options as never),
  ...fieldParts,
} as const

export type FieldGroupHandle = PrimitiveHandle<typeof fieldGroup>

const fieldGroupParts = createParts(fieldGroup, {
  group: "div",
})

export const FieldGroup = {
  primitive: fieldGroup,
  make: (options?: Parameters<typeof fieldGroup>[0]) => makePrimitive(fieldGroup, options as never),
  ...fieldGroupParts,
} as const

export type FieldSetHandle = PrimitiveHandle<typeof fieldSet>

const fieldSetParts = createParts(fieldSet, {
  set: "fieldset",
  legend: "legend",
  description: "p",
})

export const FieldSet = {
  primitive: fieldSet,
  make: (options?: FieldSetOptions) => makePrimitive(fieldSet, options as never),
  ...fieldSetParts,
} as const

export type { FieldOptions, FieldSetOptions }
