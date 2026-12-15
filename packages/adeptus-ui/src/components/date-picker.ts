import { datePicker, type DatePickerOptions as SdkDatePickerOptions } from "@ui-sdk/core/date-picker"
import {
  createParts,
  heading,
  localPrimitive,
  makePrimitive,
  type PrimitiveHandle,
  type PrimitiveInit,
} from "../primitive"

/**
 * The handle `DatePicker.make` returns. Parts take it, or a `DatePicker.local` handle, as
 * their second argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type DatePickerHandle = PrimitiveHandle<typeof datePicker>

const datePickerParts = createParts(datePicker, {
  root: "div",
  input: "input",
  "hidden-input": "input",
  trigger: { tag: "button", defaultAttrs: { type: "button" } },
  content: { tag: "div", optional: true },
  viewport: { tag: "div", optional: true },
  hint: "div",
  clear: { tag: "button", defaultAttrs: { type: "button" } },
  preset: { tag: "button", defaultAttrs: { type: "button" } },
  heading: heading("h3"),
  previous: { tag: "button", defaultAttrs: { type: "button" } },
  next: { tag: "button", defaultAttrs: { type: "button" } },
  "month-select": "select",
  "year-select": "select",
  grid: "div",
  weekdays: "div",
  weekday: "div",
  week: "div",
  day: { tag: "button", defaultAttrs: { type: "button" } },
})

/**
 * A date field with a calendar in a popup, for one date or a range.
 *
 * `Input` takes a typed date and `Trigger` opens `Content`, a `dialog` that holds the calendar
 * parts: `Grid`, `Week` and `Day` and the others, as in `Calendar`. `Content` and `Viewport`
 * are drawn only while it is open. `HiddenInput` is a hidden input that submits the value
 * under `name`.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { DatePicker } from "@adeptus/ui/date-picker"
 * import { readPartState } from "@adeptus/ui/primitive"
 *
 * export const Departure = Page.component({
 *   state: () => ({ date: null as string | null, open: false, picker: DatePicker.local({ id: "departure", name: "departure" }) }),
 * }, (_, __, ui) => {
 *   const { date, open, picker } = ui.state.value
 *   return picker.render({
 *     value: date,
 *     open,
 *     onValueChange: value => ui.state.update(s => ({ ...s, date: typeof value === "string" ? value : null })),
 *     onOpenChange: next => ui.state.update(s => ({ ...s, open: next })),
 *   }, () => DatePicker.Root(ui, picker, {},
 *     DatePicker.Input(ui, picker),
 *     DatePicker.Trigger(ui, picker, {}, "Choose date"),
 *     DatePicker.HiddenInput(ui, picker),
 *     DatePicker.Content(ui, picker, {},
 *       DatePicker.Heading(ui, picker, {}, readPartState(picker, "heading").label),
 *       DatePicker.Grid(ui, picker, {},
 *         ...readPartState(picker, "grid").weeks.map(week => DatePicker.Week(ui, picker, {},
 *           ...week.map(({ date }) =>
 *             DatePicker.Day(ui, picker, { slotProps: { value: date } }, readPartState(picker, "day", { value: date }).label))))))))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const DatePicker = {
  /**
   * The `@ui-sdk/core` primitive behind the date picker: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: datePicker,
  /**
   * Creates a date picker that lives as long as the current `Scope`, for a layer or a service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: PrimitiveInit<DatePickerOptions>) => makePrimitive(datePicker, options),
  /**
   * Creates a date picker owned by one `Page.component`: allocate it in the component's
   * `state` and draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: PrimitiveInit<DatePickerOptions>) => localPrimitive(datePicker, options),
  ...datePickerParts,
} as const

/**
 * The options of the `datePicker` primitive from `@ui-sdk/core/date-picker`, which
 * `DatePicker.make` and `DatePicker.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type DatePickerOptions = SdkDatePickerOptions
