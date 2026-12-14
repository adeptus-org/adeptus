import { imageCropper, type ImageCropperOptions } from "@ui-sdk/core/image-cropper"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

export type ImageCropperHandle = PrimitiveHandle<typeof imageCropper>

const imageCropperParts = createParts(imageCropper, {
  root: "div",
  viewport: "div",
  image: "img",
  selection: "div",
  grid: "div",
  handle: "div",
  zoom: { tag: "button", defaultAttrs: { type: "button" } },
  rotate: { tag: "button", defaultAttrs: { type: "button" } },
  flip: { tag: "button", defaultAttrs: { type: "button" } },
})

export const ImageCropper = {
  primitive: imageCropper,
  make: (options: PrimitiveInit<ImageCropperOptions>) => makePrimitive(imageCropper, options),
  local: (options: PrimitiveInit<ImageCropperOptions>) => localPrimitive(imageCropper, options),
  ...imageCropperParts,
} as const

export type { ImageCropperOptions }
