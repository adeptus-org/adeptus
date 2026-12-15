import { calendar, type CalendarOptions as SdkCalendarOptions } from "@ui-sdk/core/calendar"
import {
  createParts,
  heading,
  localPrimitive,
  makePrimitive,
  type PrimitiveHandle,
  type PrimitiveInit,
} from "../primitive"

/**
 * The handle `Calendar.make` returns. Parts take it, or a `Calendar.local` handle, as their
 * second argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type CalendarHandle = PrimitiveHandle<typeof calendar>

const calendarParts = createParts(calendar, {
  root: "div",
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
 * A month grid that picks a date or a range of dates.
 *
 * Follows the WAI-ARIA grid pattern for date pickers from `@ui-sdk/core`: `Grid` has
 * `role="grid"`, `Weekdays` and each `Week` are rows, each `Weekday` is a column header and
 * each `Day` is a `gridcell` button. Read the weeks with `readPartState(handle, "grid")` and
 * draw a `Day` per cell. The parts draw no text of their own: pass the labels their states
 * give. It has no form input of its own. `DatePicker` adds one.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { Calendar } from "@adeptus/ui/calendar"
 * import { readPartState } from "@adeptus/ui/primitive"
 *
 * export const Due = Page.component({
 *   state: () => ({ date: "2026-12-14", calendar: Calendar.local({ id: "due" }) }),
 * }, (_, __, ui) => {
 *   const { date, calendar } = ui.state.value
 *   return calendar.render({
 *     value: date,
 *     onValueChange: value => ui.state.update(s => ({ ...s, date: typeof value === "string" ? value : s.date })),
 *   }, () => {
 *     const { weeks, weekdays } = readPartState(calendar, "grid")
 *     const day = (value: string) =>
 *       Calendar.Day(ui, calendar, { slotProps: { value } }, readPartState(calendar, "day", { value }).label)
 *     return Calendar.Root(ui, calendar, {},
 *       Calendar.Previous(ui, calendar, {}, "‹"),
 *       Calendar.Heading(ui, calendar, {}, readPartState(calendar, "heading").label),
 *       Calendar.Next(ui, calendar, {}, "›"),
 *       Calendar.Grid(ui, calendar, {},
 *         Calendar.Weekdays(ui, calendar, {},
 *           ...weekdays.map((_, index) =>
 *             Calendar.Weekday(ui, calendar, { slotProps: { index } }, readPartState(calendar, "weekday", { index }).label))),
 *         ...weeks.map(week => Calendar.Week(ui, calendar, {}, ...week.map(cell => day(cell.date))))))
 *   })
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const Calendar = {
  /**
   * The `@ui-sdk/core` primitive behind the calendar: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: calendar,
  /**
   * Creates a calendar that lives as long as the current `Scope`, for a layer or a service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: PrimitiveInit<CalendarOptions>) => makePrimitive(calendar, options),
  /**
   * Creates a calendar owned by one `Page.component`: allocate it in the component's `state`
   * and draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: PrimitiveInit<CalendarOptions>) => localPrimitive(calendar, options),
  ...calendarParts,
} as const

/**
 * The options of the `calendar` primitive from `@ui-sdk/core/calendar`, which
 * `Calendar.make` and `Calendar.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type CalendarOptions = SdkCalendarOptions
