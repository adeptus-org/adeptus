import { imageCropper, type ImageCropperOptions } from "@ui-sdk/core/image-cropper"
import { createParts, makePrimitive, type PrimitiveHandle } from "../primitive"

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
  make: (options?: ImageCropperOptions) => makePrimitive(imageCropper, options as never),
  ...imageCropperParts,
} as const

export type { ImageCropperOptions }
