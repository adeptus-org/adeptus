import { input, type InputOptions, inputGroup, type InputGroupOptions, textarea, type TextareaOptions } from "@ui-sdk/core/input"
import { createParts, makePrimitive, type PrimitiveHandle } from "../primitive"

export type InputHandle = PrimitiveHandle<typeof input>

const inputParts = createParts(input, {
  root: "input",
})

export const Input = {
  primitive: input,
  make: (options?: InputOptions) => makePrimitive(input, options as never),
  ...inputParts,
} as const

export type InputGroupHandle = PrimitiveHandle<typeof inputGroup>

const inputGroupParts = createParts(inputGroup, {
  group: "div",
  clear: { tag: "button", defaultAttrs: { type: "button" } },
})

export const InputGroup = {
  primitive: inputGroup,
  make: (options?: InputGroupOptions) => makePrimitive(inputGroup, options as never),
  ...inputGroupParts,
} as const

export type TextareaHandle = PrimitiveHandle<typeof textarea>

const textareaParts = createParts(textarea, {
  root: "input",
})

export const Textarea = {
  primitive: textarea,
  make: (options?: TextareaOptions) => makePrimitive(textarea, options as never),
  ...textareaParts,
} as const

export type { InputOptions, InputGroupOptions, TextareaOptions }
