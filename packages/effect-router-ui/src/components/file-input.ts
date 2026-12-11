import { fileInput, type FileInputOptions } from "@ui-sdk/core/file-input"
import { createParts, makePrimitive, type PrimitiveHandle } from "../primitive"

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
  make: (options?: FileInputOptions) => makePrimitive(fileInput, options as never),
  ...fileInputParts,
} as const

export type { FileInputOptions }
