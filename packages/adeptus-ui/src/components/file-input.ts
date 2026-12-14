import { fileInput, type FileInputOptions } from "@ui-sdk/core/file-input"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

export type FileInputHandle = PrimitiveHandle<typeof fileInput>

const fileInputParts = createParts(fileInput, {
  root: "div",
  input: "input",
  trigger: { tag: "button", defaultAttrs: { type: "button" } },
  dropzone: "div",
  list: "div",
  item: "div",
  "item-remove": { tag: "button", defaultAttrs: { type: "button" } },
})

export const FileInput = {
  primitive: fileInput,
  make: (options: PrimitiveInit<FileInputOptions>) => makePrimitive(fileInput, options),
  local: (options: PrimitiveInit<FileInputOptions>) => localPrimitive(fileInput, options),
  ...fileInputParts,
} as const

export type { FileInputOptions }
