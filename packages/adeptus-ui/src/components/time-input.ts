import { timeInput, type TimeInputOptions as SdkTimeInputOptions } from "@ui-sdk/core/time-input"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

/**
 * The handle `TimeInput.make` returns. Parts take it, or a `TimeInput.local` handle, as their
 * second argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type TimeInputHandle = PrimitiveHandle<typeof timeInput>

const timeInputParts = createParts(timeInput, {
  root: "div",
  segment: "div",
  "hidden-input": "input",
})

/**
 * A time field typed segment by segment, such as hours and minutes.
 *
 * `Root` is a `group` that holds one `Segment` per entry of its state's `segments`, in the
 * order the locale shows them: read them with `readPartState(handle, "root")`. `HiddenInput`
 * is a hidden input that submits the value under `name`.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { readPartState } from "@adeptus/ui/primitive"
 * import { TimeInput } from "@adeptus/ui/time-input"
 *
 * export const Alarm = Page.component({
 *   state: () => ({ time: "07:30" as string | null, alarm: TimeInput.local({ id: "alarm", name: "alarm" }) }),
 * }, (_, __, ui) => {
 *   const { time, alarm } = ui.state.value
 *   return alarm.render({
 *     value: time,
 *     onValueChange: value => ui.state.update(s => ({ ...s, time: value })),
 *   }, () => TimeInput.Root(ui, alarm, { attrs: { "aria-label": "Alarm" } },
 *     ...readPartState(alarm, "root").segments.map(segment =>
 *       TimeInput.Segment(ui, alarm, { slotProps: { segment } })),
 *     TimeInput.HiddenInput(ui, alarm)))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const TimeInput = {
  /**
   * The `@ui-sdk/core` primitive behind the time input: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: timeInput,
  /**
   * Creates a time input that lives as long as the current `Scope`, for a layer or a service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: PrimitiveInit<TimeInputOptions>) => makePrimitive(timeInput, options),
  /**
   * Creates a time input owned by one `Page.component`: allocate it in the component's `state`
   * and draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: PrimitiveInit<TimeInputOptions>) => localPrimitive(timeInput, options),
  ...timeInputParts,
} as const

/**
 * The options of the `timeInput` primitive from `@ui-sdk/core/time-input`, which
 * `TimeInput.make` and `TimeInput.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type TimeInputOptions = SdkTimeInputOptions
