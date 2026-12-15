import { waterfall, type WaterfallOptions as SdkWaterfallOptions } from "@ui-sdk/core/waterfall"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

/**
 * The handle `Waterfall.make` returns. Parts take it, or a `Waterfall.local` handle, as their
 * second argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type WaterfallHandle = PrimitiveHandle<typeof waterfall>

const waterfallParts = createParts(waterfall, {
  root: "div",
  "header-row": "div",
  "column-header": "div",
  axis: "div",
  tick: "div",
  mark: "div",
  row: "div",
  "row-header": "div",
  indicator: "span",
  cell: "div",
  bar: "div",
})

/**
 * A timeline of nested spans, such as a request trace, drawn as a tree grid.
 *
 * Follows the WAI-ARIA treegrid pattern from `@ui-sdk/core`: `Root` has `role="treegrid"`,
 * each `Row` is a `row` with a `RowHeader`, and each `Bar` is a `gridcell` labelled with its
 * start and duration. Pass the row's `value` to its parts. `@ui-sdk/core` marks this control
 * experimental. It has no form input of its own.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { Waterfall } from "@adeptus/ui/waterfall"
 *
 * const spans = [
 *   { value: "request", label: "GET /orders", start: 0, duration: 120, children: [
 *     { value: "query", label: "SELECT orders", start: 10, duration: 80 },
 *   ] },
 * ]
 *
 * export const Trace = Page.component({
 *   state: () => ({ trace: Waterfall.local({ id: "trace", items: spans }) }),
 * }, (_, __, ui) => {
 *   const { trace } = ui.state.value
 *   return trace.render({}, () => Waterfall.Root(ui, trace, { attrs: { "aria-label": "Trace" } },
 *     ...["request", "query"].map(value => Waterfall.Row(ui, trace, { slotProps: { value } },
 *       Waterfall.RowHeader(ui, trace, { slotProps: { value } }, value),
 *       Waterfall.Bar(ui, trace, { slotProps: { value } })))))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const Waterfall = {
  /**
   * The `@ui-sdk/core` primitive behind the waterfall: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: waterfall,
  /**
   * Creates a waterfall that lives as long as the current `Scope`, for a layer or a service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: PrimitiveInit<WaterfallOptions>) => makePrimitive(waterfall, options),
  /**
   * Creates a waterfall owned by one `Page.component`: allocate it in the component's `state`
   * and draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: PrimitiveInit<WaterfallOptions>) => localPrimitive(waterfall, options),
  ...waterfallParts,
} as const

/**
 * The options of the `waterfall` primitive from `@ui-sdk/core/waterfall`, which
 * `Waterfall.make` and `Waterfall.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type WaterfallOptions = SdkWaterfallOptions
