import { meter, type MeterOptions as SdkMeterOptions } from "@ui-sdk/core/meter"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

/**
 * The handle `Meter.make` returns. Parts take it, or a `Meter.local` handle, as their second
 * argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type MeterHandle = PrimitiveHandle<typeof meter>

const meterParts = createParts(meter, {
  root: "div",
  track: "div",
  indicator: "span",
  label: "label",
  value: "div",
})

/**
 * A gauge of a value within a known range, such as the storage used.
 *
 * Follows the WAI-ARIA meter pattern from `@ui-sdk/core`: `Root` has `role="meter"` with the
 * value and its bounds, labelled by `Label`. `Indicator` fills `Track`, and `Value` is hidden
 * from assistive technology and draws no text of its own. It has no form input of its own.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { Meter } from "@adeptus/ui/meter"
 *
 * export const Storage = Page.component({
 *   state: () => ({ meter: Meter.local({ id: "storage", value: 72 }) }),
 * }, (_, __, ui) => {
 *   const { meter } = ui.state.value
 *   return meter.render({}, () => Meter.Root(ui, meter, {},
 *     Meter.Label(ui, meter, {}, "Storage used"),
 *     Meter.Track(ui, meter, {}, Meter.Indicator(ui, meter)),
 *     Meter.Value(ui, meter, {}, "72%")))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const Meter = {
  /**
   * The `@ui-sdk/core` primitive behind the meter: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: meter,
  /**
   * Creates a meter that lives as long as the current `Scope`, for a layer or a service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: PrimitiveInit<MeterOptions>) => makePrimitive(meter, options),
  /**
   * Creates a meter owned by one `Page.component`: allocate it in the component's `state` and
   * draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: PrimitiveInit<MeterOptions>) => localPrimitive(meter, options),
  ...meterParts,
} as const

/**
 * The options of the `meter` primitive from `@ui-sdk/core/meter`, which
 * `Meter.make` and `Meter.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type MeterOptions = SdkMeterOptions
