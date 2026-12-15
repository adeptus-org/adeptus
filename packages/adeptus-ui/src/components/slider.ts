import { slider, type SliderOptions as SdkSliderOptions } from "@ui-sdk/core/slider"
import type { Attributes, Child } from "@adeptus/core/renderer/template"
import type { Page } from "@adeptus/core/web"
import type { PrimitiveParts } from "../handle"
import {
  createParts,
  localPrimitive,
  makePrimitive,
  partEl,
  type PrimitiveHandle,
  type PrimitiveInit,
} from "../primitive"

/**
 * The handle `Slider.make` returns. Parts take it, or a `Slider.local` handle, as their second
 * argument.
 *
 * @since 0.1.0
 * @category Controls
 */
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

/**
 * The options of `Slider.Thumb`: which thumb it is, the name of its range input and the
 * thumb's attributes.
 *
 * @since 0.1.0
 * @category Parts
 */
export interface SliderThumbOptions<CN = never> {
  /** Which thumb of a range it is, from 0. Defaults to 0. */
  readonly index?: number
  /** The `aria-label` of the thumb's hidden range input. */
  readonly ariaLabel?: string
  readonly attrs?: Attributes<HTMLDivElement, CN>
}

/**
 * Renders the slider thumb together with its hidden accessible range input (`thumb-input`).
 * Place inside `Slider.Track` so core positions the thumb relative to the track.
 */
function Thumb<
  CN = never,
  const C extends ReadonlyArray<Child<unknown, unknown>> = ReadonlyArray<Child<unknown, unknown>>,
>(ui: Page.TemplateUI, handle: PrimitiveParts<typeof slider>, options?: SliderThumbOptions<CN>, ...children: C) {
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

/**
 * A slider that picks a number, or a range with several thumbs.
 *
 * Follows the WAI-ARIA slider pattern from `@ui-sdk/core`: `Root` is a `group`, and each
 * `Thumb` draws its hidden range input, `ThumbInput`, which has `role="slider"`. `Indicator`
 * fills `Track` up to the value. `Input` is a hidden input that submits the value under
 * `name`.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { Slider } from "@adeptus/ui/slider"
 *
 * export const Volume = Page.component({
 *   state: () => ({ volume: 30, slider: Slider.local<number>({ id: "volume", name: "volume", min: 0, max: 100 }) }),
 * }, (_, __, ui) => {
 *   const { volume, slider } = ui.state.value
 *   return slider.render({
 *     value: volume,
 *     onValueChange: value => ui.state.update(s => ({ ...s, volume: value })),
 *   }, () => Slider.Root(ui, slider, {},
 *     Slider.Control(ui, slider, {},
 *       Slider.Track(ui, slider, {},
 *         Slider.Indicator(ui, slider),
 *         Slider.Thumb(ui, slider, { ariaLabel: "Volume" }))),
 *     Slider.Input(ui, slider)))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const Slider = {
  /**
   * The `@ui-sdk/core` primitive behind the slider: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: slider,
  /**
   * Creates a slider that lives as long as the current `Scope`, for a layer or a service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: <V extends number | number[] = number>(options: PrimitiveInit<SliderOptions<V>>) =>
    makePrimitive<typeof slider, V>(slider, options),
  /**
   * Creates a slider owned by one `Page.component`: allocate it in the component's `state` and
   * draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: <V extends number | number[] = number>(options: PrimitiveInit<SliderOptions<V>>) =>
    localPrimitive<typeof slider, V>(slider, options),
  ...parts,
  // Parts newer than the control. The API reference describes each from its slot.
  /** @since 0.2.0 */
  Input: parts.Input,
  /** @since 0.2.0 */
  ThumbInput: parts.ThumbInput,
  /**
   * Draws a thumb with its hidden range input, `ThumbInput`, which has `role="slider"`.
   *
   * Place it inside `Slider.Track` so the thumb is positioned along the track. A range
   * draws one per value, each with its `index`.
   *
   * @since 0.1.0
   * @category Parts
   */
  Thumb,
} as const

/**
 * The options of the `slider` primitive from `@ui-sdk/core/slider`, which
 * `Slider.make` and `Slider.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type SliderOptions<Value extends number | number[] = number | number[]> = SdkSliderOptions<Value>
