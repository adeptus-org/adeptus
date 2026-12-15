import { colorPicker, type ColorPickerOptions as SdkColorPickerOptions } from "@ui-sdk/core/color-picker"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

/**
 * The handle `ColorPicker.make` returns. Parts take it, or a `ColorPicker.local` handle, as
 * their second argument.
 *
 * @since 0.1.0
 * @category Controls
 */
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

/**
 * A color picker with a saturation and brightness area, channel sliders, text inputs and
 * swatches.
 *
 * `Root` is a `group`. `AreaThumb` is a two-dimensional `slider` and `SliderThumb` a `slider`,
 * after the WAI-ARIA slider pattern, and `Swatches` is a `listbox` of `SwatchItem` options.
 * `@ui-sdk/core` marks this control experimental. `HiddenInput` is a hidden input that submits
 * the color under `name`.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { ColorPicker } from "@adeptus/ui/color-picker"
 *
 * export const Accent = Page.component({
 *   state: () => ({ color: "#0b7285", picker: ColorPicker.local({ id: "accent", name: "accent" }) }),
 * }, (_, __, ui) => {
 *   const { color, picker } = ui.state.value
 *   return picker.render({
 *     value: color,
 *     onValueChange: value => ui.state.update(s => ({ ...s, color: value })),
 *   }, () => ColorPicker.Root(ui, picker, {},
 *     ColorPicker.Area(ui, picker, {},
 *       ColorPicker.AreaCanvas(ui, picker),
 *       ColorPicker.AreaThumb(ui, picker)),
 *     ColorPicker.Slider(ui, picker, {}, ColorPicker.SliderThumb(ui, picker)),
 *     ColorPicker.Input(ui, picker),
 *     ColorPicker.HiddenInput(ui, picker)))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const ColorPicker = {
  /**
   * The `@ui-sdk/core` primitive behind the color picker: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: colorPicker,
  /**
   * Creates a color picker that lives as long as the current `Scope`, for a layer or a
   * service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: PrimitiveInit<ColorPickerOptions>) => makePrimitive(colorPicker, options),
  /**
   * Creates a color picker owned by one `Page.component`: allocate it in the component's
   * `state` and draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: PrimitiveInit<ColorPickerOptions>) => localPrimitive(colorPicker, options),
  ...colorPickerParts,
} as const

/**
 * The options of the `colorPicker` primitive from `@ui-sdk/core/color-picker`, which
 * `ColorPicker.make` and `ColorPicker.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type ColorPickerOptions = SdkColorPickerOptions
