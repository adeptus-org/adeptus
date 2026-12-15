import {
  toggle,
  type ToggleOptions as SdkToggleOptions,
  toggleGroup,
  type ToggleGroupOptions as SdkToggleGroupOptions,
} from "@ui-sdk/core/toggle"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

/**
 * The handle `Toggle.make` returns. Parts take it, or a `Toggle.local` handle, as their second
 * argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type ToggleHandle = PrimitiveHandle<typeof toggle>

const toggleParts = createParts(toggle, {
  root: { tag: "button", defaultAttrs: { type: "button" } },
  icon: "span",
})

/**
 * A button that stays pressed or not.
 *
 * Follows the WAI-ARIA button pattern for toggle buttons from `@ui-sdk/core`: `Root` is a
 * button with `aria-pressed`, and `Icon` is hidden from assistive technology. It has no form
 * input of its own.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { Toggle } from "@adeptus/ui/toggle"
 *
 * export const Bold = Page.component({
 *   state: () => ({ pressed: false, bold: Toggle.local({ id: "bold" }) }),
 * }, (_, __, ui) => {
 *   const { pressed, bold } = ui.state.value
 *   return bold.render({
 *     pressed,
 *     onPressedChange: next => ui.state.update(s => ({ ...s, pressed: next })),
 *   }, () => Toggle.Root(ui, bold, { attrs: { "aria-label": "Bold" } }, Toggle.Icon(ui, bold, {}, "B")))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const Toggle = {
  /**
   * The `@ui-sdk/core` primitive behind the toggle: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: toggle,
  /**
   * Creates a toggle that lives as long as the current `Scope`, for a layer or a service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: PrimitiveInit<ToggleOptions>) => makePrimitive(toggle, options),
  /**
   * Creates a toggle owned by one `Page.component`: allocate it in the component's `state` and
   * draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: PrimitiveInit<ToggleOptions>) => localPrimitive(toggle, options),
  ...toggleParts,
} as const

/**
 * The handle `ToggleGroup.make` returns. Parts take it, or a `ToggleGroup.local` handle, as
 * their second argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type ToggleGroupHandle = PrimitiveHandle<typeof toggleGroup>

const toggleGroupParts = createParts(toggleGroup, {
  group: "div",
})

/**
 * A group of toggle buttons with one list of pressed values.
 *
 * `Group` has `role="group"`. `@adeptus/ui` adapts the group's container: draw each button as
 * its own `Toggle` with a `value`. It has no form input of its own.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { Toggle, ToggleGroup } from "@adeptus/ui/toggle"
 *
 * export const Align = Page.component({
 *   state: () => ({
 *     align: ["left"],
 *     group: ToggleGroup.local({ id: "align" }),
 *     left: Toggle.local({ id: "align-left", value: "left" }),
 *     right: Toggle.local({ id: "align-right", value: "right" }),
 *   }),
 * }, (_, __, ui) => {
 *   const { align, group, left, right } = ui.state.value
 *   return group.render({
 *     value: align,
 *     onValueChange: value => ui.state.update(s => ({ ...s, align: value })),
 *   }, () => ToggleGroup.Group(ui, group, { attrs: { "aria-label": "Alignment" } },
 *     left.render({}, () => Toggle.Root(ui, left, {}, "Left")),
 *     right.render({}, () => Toggle.Root(ui, right, {}, "Right"))))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const ToggleGroup = {
  /**
   * The `@ui-sdk/core` primitive behind the toggle group: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: toggleGroup,
  /**
   * Creates a toggle group that lives as long as the current `Scope`, for a layer or a
   * service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: PrimitiveInit<ToggleGroupOptions>) => makePrimitive(toggleGroup, options),
  /**
   * Creates a toggle group owned by one `Page.component`: allocate it in the component's
   * `state` and draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: PrimitiveInit<ToggleGroupOptions>) => localPrimitive(toggleGroup, options),
  ...toggleGroupParts,
} as const

/**
 * The options of the `toggle` primitive from `@ui-sdk/core/toggle`, which
 * `Toggle.make` and `Toggle.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type ToggleOptions = SdkToggleOptions

/**
 * The options of the `toggleGroup` primitive from `@ui-sdk/core/toggle`, which
 * `ToggleGroup.make` and `ToggleGroup.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type ToggleGroupOptions<T extends string = string> = SdkToggleGroupOptions<T>
