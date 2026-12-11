import { slider, type SliderOptions } from "@ui-sdk/core/slider"
import type { Attributes, Child, ClientNeedsOf, NeedsOf, TemplateElement } from "effect-router/renderer/template"
import type { Page } from "effect-router/web"
import { createParts, makePrimitive, partEl, type PrimitiveHandle } from "../primitive"

export type SliderHandle = PrimitiveHandle<typeof slider>

const parts = createParts(slider, {
  root: "div",
  control: "div",
  track: "div",
  indicator: "div",
  value: "output",
})

export interface SliderThumbOptions {
  readonly index?: number
  readonly ariaLabel?: string
  readonly attrs?: Attributes<HTMLDivElement>
}

/**
 * Renders the slider thumb together with its hidden accessible range input (`thumb-input`).
 * Place inside `Slider.Track` so core positions the thumb relative to the track.
 */
function Thumb<const C extends ReadonlyArray<Child<unknown, unknown>> = ReadonlyArray<Child<unknown, unknown>>>(
  ui: Page.TemplateUI,
  handle: SliderHandle,
  options?: SliderThumbOptions,
  ...children: C
): TemplateElement<NeedsOf<C[number]>, ClientNeedsOf<C[number]>> {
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
  ) as TemplateElement<NeedsOf<C[number]>, ClientNeedsOf<C[number]>>
}

export const Slider = {
  primitive: slider,
  make: <V extends number | number[] = number>(options?: SliderOptions<V>) =>
    makePrimitive(slider, options as SliderOptions),
  ...parts,
  Thumb,
} as const

export type { SliderOptions }
