import {
  toggle,
  type ToggleOptions as SdkToggleOptions,
  toggleGroup,
  type ToggleGroupOptions as SdkToggleGroupOptions,
} from "@ui-sdk/core/toggle"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"
import type { PrimitiveParts } from "../handle"
import type { toolbar } from "@ui-sdk/core/toolbar"
import { apiOf, scopeOf } from "../joins"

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
 * button with `aria-pressed`, and `Icon` is hidden from assistive technology. Pass a
 * `ToggleGroup` handle as `group` to make it one of that group's buttons, or a `Toolbar` handle
 * as `toolbar` to make it one of that toolbar's items. It has no form input of its own.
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
  make: (options: ToggleInit) => makePrimitive(toggle, joined(options)),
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
  local: (options: ToggleInit) => localPrimitive(toggle, joined(options)),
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
 * `Group` has `role="group"`. Each button is a `Toggle` made with the group's handle as its
 * `group` and its own `value`: the group's value says which are pressed, and pressing one
 * changes it. Pass a `Toolbar` handle as `toolbar` to make its buttons items of that toolbar.
 * It has no form input of its own.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { Toggle, ToggleGroup } from "@adeptus/ui/toggle"
 *
 * export const Align = Page.component({
 *   state: () => {
 *     const group = ToggleGroup.local({ id: "align" })
 *     return {
 *       align: ["left"],
 *       group,
 *       left: Toggle.local({ id: "align-left", value: "left", group }),
 *       right: Toggle.local({ id: "align-right", value: "right", group }),
 *     }
 *   },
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
  make: (options: ToggleGroupInit) => makePrimitive(toggleGroup, inToolbar(options)),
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
  local: (options: ToggleGroupInit) => localPrimitive(toggleGroup, inToolbar(options)),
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

/**
 * What `Toggle.make` and `Toggle.local` take: the toggle's options and `id`, and the group or
 * the toolbar it belongs to.
 *
 * @since 0.2.0
 * @category Controls
 */
export type ToggleInit = PrimitiveInit<ToggleOptions> & {
  /**
   * The `ToggleGroup` it belongs to. The group's value then says whether it is pressed, by its
   * `value`, pressing it changes that value, and it takes the group's `disabled`.
   */
  readonly group?: PrimitiveParts<typeof toggleGroup>
  /**
   * The `Toolbar` it sits in, outside a group. It then takes part in the toolbar's single tab
   * stop and arrow keys, and takes the toolbar's `disabled`. A toggle in a group leaves this to
   * the group.
   */
  readonly toolbar?: PrimitiveParts<typeof toolbar>
}

/**
 * What `ToggleGroup.make` and `ToggleGroup.local` take: the group's options and `id`, and the
 * toolbar it sits in.
 *
 * @since 0.2.0
 * @category Controls
 */
export type ToggleGroupInit = PrimitiveInit<ToggleGroupOptions> & {
  /**
   * The `Toolbar` it sits in. Its toggles then take part in the toolbar's single tab stop and
   * arrow keys, and take the toolbar's `disabled`.
   */
  readonly toolbar?: PrimitiveParts<typeof toolbar>
}

const joined = ({ group, toolbar, ...options }: ToggleInit) => ({
  ...options,
  ...(group === undefined ? {} : { group: apiOf(group) }),
  ...(toolbar === undefined ? {} : { toolbar: scopeOf(toolbar) }),
})

const inToolbar = ({ toolbar, ...options }: ToggleGroupInit) =>
  toolbar === undefined ? options : { ...options, toolbar: scopeOf(toolbar) }
