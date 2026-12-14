import { input, type InputOptions, inputGroup, type InputGroupOptions, textarea, type TextareaOptions } from "@ui-sdk/core/input"
import { createParts, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

export type InputHandle = PrimitiveHandle<typeof input>

const inputParts = createParts(input, {
  root: "input",
})

export const Input = {
  primitive: input,
  make: (options: PrimitiveInit<InputOptions>) => makePrimitive(input, options),
  ...inputParts,
} as const

export type InputGroupHandle = PrimitiveHandle<typeof inputGroup>

const inputGroupParts = createParts(inputGroup, {
  group: "div",
  clear: { tag: "button", defaultAttrs: { type: "button" } },
})

export const InputGroup = {
  primitive: inputGroup,
  make: (options: PrimitiveInit<InputGroupOptions>) => makePrimitive(inputGroup, options),
  ...inputGroupParts,
} as const

export type TextareaHandle = PrimitiveHandle<typeof textarea>

const textareaParts = createParts(textarea, {
  root: "textarea",
})

export const Textarea = {
  primitive: textarea,
  make: (options: PrimitiveInit<TextareaOptions>) => makePrimitive(textarea, options),
  ...textareaParts,
} as const

export type { InputOptions, InputGroupOptions, TextareaOptions }
