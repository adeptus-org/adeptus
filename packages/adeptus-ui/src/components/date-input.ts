import { dateInput, type DateInputOptions as SdkDateInputOptions } from "@ui-sdk/core/date-input"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

/**
 * The handle `DateInput.make` returns. Parts take it, or a `DateInput.local` handle, as their
 * second argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type DateInputHandle = PrimitiveHandle<typeof dateInput>

const dateInputParts = createParts(dateInput, {
  root: "div",
  segment: "div",
  "hidden-input": "input",
})

/**
 * A date field typed segment by segment, such as day, month and year.
 *
 * `Root` is a `group` that holds one `Segment` per entry of its state's `segments`, in the
 * order the locale shows them: read them with `readPartState(handle, "root")`. Its value is an
 * ISO date such as `"2026-11-02"`. `HiddenInput` is a hidden input that submits the value
 * under `name`.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { DateInput } from "@adeptus/ui/date-input"
 * import { readPartState } from "@adeptus/ui/primitive"
 *
 * export const Birthday = Page.component({
 *   state: () => ({ date: null as string | null, birthday: DateInput.local({ id: "birthday", name: "birthday" }) }),
 * }, (_, __, ui) => {
 *   const { date, birthday } = ui.state.value
 *   return birthday.render({
 *     value: date,
 *     onValueChange: value => ui.state.update(s => ({ ...s, date: value })),
 *   }, () => DateInput.Root(ui, birthday, { attrs: { "aria-label": "Birthday" } },
 *     ...readPartState(birthday, "root").segments.map(segment =>
 *       DateInput.Segment(ui, birthday, { slotProps: { segment } })),
 *     DateInput.HiddenInput(ui, birthday)))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const DateInput = {
  /**
   * The `@ui-sdk/core` primitive behind the date input: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: dateInput,
  /**
   * Creates a date input that lives as long as the current `Scope`, for a layer or a service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: PrimitiveInit<DateInputOptions>) => makePrimitive(dateInput, options),
  /**
   * Creates a date input owned by one `Page.component`: allocate it in the component's `state`
   * and draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: PrimitiveInit<DateInputOptions>) => localPrimitive(dateInput, options),
  ...dateInputParts,
} as const

/**
 * The options of the `dateInput` primitive from `@ui-sdk/core/date-input`, which
 * `DateInput.make` and `DateInput.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type DateInputOptions = SdkDateInputOptions
