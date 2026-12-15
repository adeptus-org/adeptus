import { timeline, type TimelineOptions as SdkTimelineOptions } from "@ui-sdk/core/timeline"
import { createParts, heading, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

/**
 * The handle `Timeline.make` returns. Parts take it, or a `Timeline.local` handle, as their
 * second argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type TimelineHandle = PrimitiveHandle<typeof timeline>

const timelineParts = createParts(timeline, {
  root: "div",
  item: "div",
  marker: "span",
  connector: "span",
  time: "div",
  title: heading("h3"),
  description: "p",
})

/**
 * A list of events in order, each with a marker, a title and a time.
 *
 * `Root` has `role="list"` and each `Item` is a `listitem` labelled by its `Title` and
 * described by its `Time`. Pass the item's `value` to each of its parts. It has no form input
 * of its own.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { Timeline } from "@adeptus/ui/timeline"
 *
 * const events = [
 *   { id: "ordered", title: "Ordered", time: "Mon 09:12" },
 *   { id: "shipped", title: "Shipped", time: "Tue 14:40" },
 * ]
 *
 * export const Tracking = Page.component({
 *   state: () => ({ timeline: Timeline.local({ id: "tracking" }) }),
 * }, (_, __, ui) => {
 *   const { timeline } = ui.state.value
 *   return timeline.render({}, () => Timeline.Root(ui, timeline, { attrs: { "aria-label": "Shipment" } },
 *     ...events.map(({ id, title, time }) => Timeline.Item(ui, timeline, { slotProps: { value: id } },
 *       Timeline.Marker(ui, timeline, { slotProps: { value: id } }),
 *       Timeline.Title(ui, timeline, { slotProps: { value: id } }, title),
 *       Timeline.Time(ui, timeline, { slotProps: { value: id } }, time)))))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const Timeline = {
  /**
   * The `@ui-sdk/core` primitive behind the timeline: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: timeline,
  /**
   * Creates a timeline that lives as long as the current `Scope`, for a layer or a service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: PrimitiveInit<TimelineOptions>) => makePrimitive(timeline, options),
  /**
   * Creates a timeline owned by one `Page.component`: allocate it in the component's `state`
   * and draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: PrimitiveInit<TimelineOptions>) => localPrimitive(timeline, options),
  ...timelineParts,
} as const

/**
 * The options of the `timeline` primitive from `@ui-sdk/core/timeline`, which
 * `Timeline.make` and `Timeline.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type TimelineOptions = SdkTimelineOptions
