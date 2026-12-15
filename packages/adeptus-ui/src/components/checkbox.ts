import {
  checkbox,
  type CheckboxOptions as SdkCheckboxOptions,
  checkboxGroup,
  type CheckboxGroupOptions as SdkCheckboxGroupOptions,
} from "@ui-sdk/core/checkbox"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"
import type { PrimitiveParts } from "../handle"
import { apiOf } from "../joins"

/**
 * The handle `Checkbox.make` returns. Parts take it, or a `Checkbox.local` handle, as their
 * second argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type CheckboxHandle = PrimitiveHandle<typeof checkbox>

const checkboxParts = createParts(checkbox, {
  root: { tag: "button", defaultAttrs: { type: "button" } },
  input: "input",
  indicator: "span",
})

/**
 * A checkbox, drawn as a button, that is checked, unchecked or indeterminate.
 *
 * Follows the WAI-ARIA checkbox pattern from `@ui-sdk/core`: `Root` is a button with
 * `role="checkbox"` and `aria-checked`, and `Indicator` shows the mark. `Input` is a hidden
 * native checkbox that submits `name` with its `value`, `on` by default, while the box is
 * checked. Pass a `CheckboxGroup` handle as `group` to make it one of that group's boxes.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { Checkbox } from "@adeptus/ui/checkbox"
 *
 * export const Terms = Page.component({
 *   state: () => ({ checked: false, terms: Checkbox.local({ id: "terms", name: "terms" }) }),
 * }, (_, __, ui) => {
 *   const { checked, terms } = ui.state.value
 *   return terms.render({
 *     checked,
 *     onCheckedChange: next => ui.state.update(s => ({ ...s, checked: next === true })),
 *   }, () => ui.el("label", {},
 *     Checkbox.Root(ui, terms, {}, Checkbox.Indicator(ui, terms, {}, "✓")),
 *     Checkbox.Input(ui, terms),
 *     "I accept the terms"))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const Checkbox = {
  /**
   * The `@ui-sdk/core` primitive behind the checkbox: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: checkbox,
  /**
   * Creates a checkbox that lives as long as the current `Scope`, for a layer or a service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: CheckboxInit) => makePrimitive(checkbox, inGroup(options)),
  /**
   * Creates a checkbox owned by one `Page.component`: allocate it in the component's `state`
   * and draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: CheckboxInit) => localPrimitive(checkbox, inGroup(options)),
  ...checkboxParts,
} as const

/**
 * The handle `CheckboxGroup.make` returns. Parts take it, or a `CheckboxGroup.local` handle,
 * as their second argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type CheckboxGroupHandle = PrimitiveHandle<typeof checkboxGroup>

const checkboxGroupParts = createParts(checkboxGroup, {
  group: "div",
  "group-input": "input",
})

/**
 * A group of checkboxes with one list of checked values, one `name` and one `required` rule.
 *
 * `Group` has `role="group"`. Each box is a `Checkbox` made with the group's handle as its
 * `group` and its own `value`: the group's value says which are checked, checking one changes
 * it, and the boxes submit their values under the group's `name`. `GroupInput` is a hidden
 * native checkbox that carries the group's `required` to the form, so the browser blocks
 * submission until one is checked.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { Checkbox, CheckboxGroup } from "@adeptus/ui/checkbox"
 *
 * export const Toppings = Page.component({
 *   state: () => {
 *     const toppings = CheckboxGroup.local({ id: "toppings", name: "toppings", required: true })
 *     const boxes = ["cheese", "ham"].map(value =>
 *       ({ value, box: Checkbox.local({ id: `topping-${value}`, value, group: toppings }) }))
 *     return { chosen: ["cheese"], toppings, boxes }
 *   },
 * }, (_, __, ui) => {
 *   const { chosen, toppings, boxes } = ui.state.value
 *   return toppings.render({
 *     value: chosen,
 *     onValueChange: value => ui.state.update(s => ({ ...s, chosen: value })),
 *   }, () => CheckboxGroup.Group(ui, toppings, { attrs: { "aria-label": "Toppings" } },
 *     CheckboxGroup.GroupInput(ui, toppings),
 *     ...boxes.map(({ value, box }) => box.render({}, () =>
 *       ui.el("label", {}, Checkbox.Root(ui, box, {}, Checkbox.Indicator(ui, box, {}, "✓")), Checkbox.Input(ui, box), value)))))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const CheckboxGroup = {
  /**
   * The `@ui-sdk/core` primitive behind the checkbox group: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: checkboxGroup,
  /**
   * Creates a checkbox group that lives as long as the current `Scope`, for a layer or a
   * service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: PrimitiveInit<CheckboxGroupOptions>) => makePrimitive(checkboxGroup, options),
  /**
   * Creates a checkbox group owned by one `Page.component`: allocate it in the component's
   * `state` and draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: PrimitiveInit<CheckboxGroupOptions>) => localPrimitive(checkboxGroup, options),
  ...checkboxGroupParts,
} as const

/**
 * The options of the `checkbox` primitive from `@ui-sdk/core/checkbox`, which
 * `Checkbox.make` and `Checkbox.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type CheckboxOptions = SdkCheckboxOptions

/**
 * The options of the `checkboxGroup` primitive from `@ui-sdk/core/checkbox`, which
 * `CheckboxGroup.make` and `CheckboxGroup.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type CheckboxGroupOptions<T extends string = string> = SdkCheckboxGroupOptions<T>

/**
 * What `Checkbox.make` and `Checkbox.local` take: the checkbox's options and `id`, and the
 * group it belongs to.
 *
 * @since 0.2.0
 * @category Controls
 */
export type CheckboxInit = PrimitiveInit<CheckboxOptions> & {
  /**
   * The `CheckboxGroup` it belongs to. The group's value then says whether it is checked, by
   * its `value`, and checking it changes that value. It also takes the group's `name`,
   * `disabled`, `readOnly` and `form`. With `parent`, it checks or unchecks the whole group.
   */
  readonly group?: PrimitiveParts<typeof checkboxGroup>
}

const inGroup = ({ group, ...options }: CheckboxInit) =>
  group === undefined ? options : { ...options, group: apiOf(group) }
