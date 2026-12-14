import { slider, type SliderOptions } from "@ui-sdk/core/slider"
import type { Attributes, Child } from "@adeptus/core/renderer/template"
import type { Page } from "@adeptus/core/web"
import type { PrimitiveParts } from "../handle"
import { createParts, localPrimitive, makePrimitive, partEl, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

export type SliderHandle<V extends number | number[] = number | number[]> = PrimitiveHandle<typeof slider, V>

const parts = createParts(slider, {
  root: "div",
  control: "div",
  track: "div",
  indicator: "div",
  value: "output",
  thumb: "div",
  "thumb-input": "input",
  input: "input",
})

export interface SliderThumbOptions<CN = never> {
  readonly index?: number
  readonly ariaLabel?: string
  readonly attrs?: Attributes<HTMLDivElement, CN>
}

/**
 * Renders the slider thumb together with its hidden accessible range input (`thumb-input`).
 * Place inside `Slider.Track` so core positions the thumb relative to the track.
 */
function Thumb<CN = never, const C extends ReadonlyArray<Child<unknown, unknown>> = ReadonlyArray<Child<unknown, unknown>>>(
  ui: Page.TemplateUI,
  handle: PrimitiveParts<typeof slider>,
  options?: SliderThumbOptions<CN>,
  ...children: C
) {
  const index = options?.index ?? 0
  const slotProps = { index, id: String(index) }
  const inputAttrs: Attributes<HTMLInputElement> = options?.ariaLabel
    ? { class: "sr-only", "aria-label": options.ariaLabel }
    : { class: "sr-only" }

  return partEl(
    ui,
    handle,
    "thumb",
    { tag: "div", slotProps, attrs: options?.attrs },
    ...children,
    partEl(ui, handle, "thumb-input", { tag: "input", slotProps, attrs: inputAttrs }),
  )
}

export const Slider = {
  primitive: slider,
  make: <V extends number | number[] = number>(options: PrimitiveInit<SliderOptions<V>>) =>
    makePrimitive<typeof slider, V>(slider, options),
  local: <V extends number | number[] = number>(options: PrimitiveInit<SliderOptions<V>>) =>
    localPrimitive<typeof slider, V>(slider, options),
  ...parts,
  Thumb,
} as const

export type { SliderOptions }
