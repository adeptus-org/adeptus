import { field, type FieldOptions, fieldGroup, fieldSet, type FieldSetOptions } from "@ui-sdk/core/field"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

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
  make: (options: PrimitiveInit<FieldOptions>) => makePrimitive(field, options),
  local: (options: PrimitiveInit<FieldOptions>) => localPrimitive(field, options),
  ...fieldParts,
} as const

export type FieldGroupHandle = PrimitiveHandle<typeof fieldGroup>

const fieldGroupParts = createParts(fieldGroup, {
  group: "div",
})

export const FieldGroup = {
  primitive: fieldGroup,
  make: (options: PrimitiveInit<Parameters<typeof fieldGroup>[0]>) => makePrimitive(fieldGroup, options),
  local: (options: PrimitiveInit<Parameters<typeof fieldGroup>[0]>) => localPrimitive(fieldGroup, options),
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
  make: (options: PrimitiveInit<FieldSetOptions>) => makePrimitive(fieldSet, options),
  local: (options: PrimitiveInit<FieldSetOptions>) => localPrimitive(fieldSet, options),
  ...fieldSetParts,
} as const

export type { FieldOptions, FieldSetOptions }
