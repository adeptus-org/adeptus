import { colorPicker, type ColorPickerOptions } from "@ui-sdk/core/color-picker"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

export type ColorPickerHandle = PrimitiveHandle<typeof colorPicker>

const colorPickerParts = createParts(colorPicker, {
  root: "div",
  area: "div",
  "area-thumb": "div",
  "area-canvas": "canvas",
  slider: "div",
  "slider-thumb": "div",
  input: "input",
  "channel-input": "input",
  swatch: "div",
  "eye-dropper": { tag: "button", defaultAttrs: { type: "button" } },
  swatches: "div",
  "swatch-item": { tag: "button", defaultAttrs: { type: "button" } },
  "hidden-input": "input",
})

export const ColorPicker = {
  primitive: colorPicker,
  make: (options: PrimitiveInit<ColorPickerOptions>) => makePrimitive(colorPicker, options),
  local: (options: PrimitiveInit<ColorPickerOptions>) => localPrimitive(colorPicker, options),
  ...colorPickerParts,
} as const

export type { ColorPickerOptions }
