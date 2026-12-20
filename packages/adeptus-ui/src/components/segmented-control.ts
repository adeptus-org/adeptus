import {
  segmentedControl,
  type SegmentedControlOptions as SdkSegmentedControlOptions,
} from "@ui-sdk/core/segmented-control"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

/**
 * The handle `SegmentedControl.make` returns. Parts take it, or a `SegmentedControl.local`
 * handle, as their second argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type SegmentedControlHandle<T extends string = string> = PrimitiveHandle<typeof segmentedControl, T>

const parts = createParts(segmentedControl, {
  root: "div",
  indicator: { tag: "span", defaultAttrs: { "aria-hidden": "true" } },
  item: { tag: "button", defaultAttrs: { type: "button" } },
  input: "input",
})

/**
 * A row of buttons that selects one value, like a radio group.
 *
 * Follows the WAI-ARIA radio group pattern from `@ui-sdk/core`: `Root` has `role="radiogroup"`
 * and each `Item` is a button with `role="radio"`. `Indicator` marks the checked item. `Input`
 * is a hidden native radio per item, which submits the value under `name`.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { SegmentedControl } from "@adeptus/ui/segmented-control"
 *
 * const views = ["list", "board"] as const
 *
 * export const View = Page.component({
 *   state: () => ({ view: "list", control: SegmentedControl.local<string>({ id: "view", name: "view", value: "list" }) }),
 * }, (_, __, ui) => {
 *   const { view, control } = ui.state.value
 *   return control.render({
 *     value: view,
 *     onValueChange: value => ui.state.update(s => ({ ...s, view: value ?? s.view })),
 *   }, () => SegmentedControl.Root(ui, control, { attrs: { "aria-label": "View" } },
 *     SegmentedControl.Indicator(ui, control),
 *     ...views.map(value => SegmentedControl.Item(ui, control, { slotProps: { value } }, value)),
 *     ...views.map(value => SegmentedControl.Input(ui, control, { slotProps: { value } }))))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const SegmentedControl = {
  /**
   * The `@ui-sdk/core` primitive behind the segmented control: its slots, options and
   * behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: segmentedControl,
  /**
   * Creates a segmented control that lives as long as the current `Scope`, for a layer or a
   * service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: <T extends string = string>(options: PrimitiveInit<SegmentedControlOptions<T>>) =>
    makePrimitive<typeof segmentedControl, T>(segmentedControl, options),
  /**
   * Creates a segmented control owned by one `Page.component`: allocate it in the component's
   * `state` and draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It takes the initial `value`, which `render` controls from then on. It starts
   * when its first part mounts and stops once none is mounted. The Effects its callbacks
   * return run with the services of the page that draws it.
   *
   * @since 0.1.0
   * @category Controls
   */
  local: <T extends string>(options: PrimitiveInit<SegmentedControlOptions<T>> & { readonly value: T }) =>
    localPrimitive<typeof segmentedControl, T>(segmentedControl, options),
  ...parts,
  // Parts newer than the control. The API reference describes each from its slot.
  /** @since 0.2.0 */
  Input: parts.Input,
} as const

/**
 * The options of the `segmentedControl` primitive from `@ui-sdk/core/segmented-control`, which
 * `SegmentedControl.make` and `SegmentedControl.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type SegmentedControlOptions<T extends string = string> = SdkSegmentedControlOptions<T>
