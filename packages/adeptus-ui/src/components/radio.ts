import { radioGroup, type RadioGroupOptions as SdkRadioGroupOptions } from "@ui-sdk/core/radio"
import type { toolbar } from "@ui-sdk/core/toolbar"
import type { PrimitiveParts } from "../handle"
import { scopeOf } from "../joins"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

/**
 * The handle `RadioGroup.make` returns. Parts take it, or a `RadioGroup.local` handle, as
 * their second argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type RadioGroupHandle = PrimitiveHandle<typeof radioGroup>

const radioGroupParts = createParts(radioGroup, {
  group: "div",
  root: { tag: "button", defaultAttrs: { type: "button" } },
  input: "input",
  indicator: "span",
})

/**
 * A group of radio buttons that selects one value.
 *
 * Follows the WAI-ARIA radio group pattern from `@ui-sdk/core`: `Group` has
 * `role="radiogroup"` and each `Root` is a button with `role="radio"`. Pass each radio's
 * `value` to its root, indicator and input. `Input` is a hidden native radio per option, which
 * submits the checked value under `name`. Pass a `Toolbar` handle as `toolbar` to make its
 * radios items of that toolbar.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { RadioGroup } from "@adeptus/ui/radio"
 *
 * const plans = ["Free", "Team", "Business"]
 *
 * export const Plan = Page.component({
 *   state: () => ({ plan: "Team", group: RadioGroup.local({ id: "plan", name: "plan" }) }),
 * }, (_, __, ui) => {
 *   const { plan, group } = ui.state.value
 *   return group.render({
 *     value: plan,
 *     onValueChange: value => ui.state.update(s => ({ ...s, plan: value ?? s.plan })),
 *   }, () => RadioGroup.Group(ui, group, { attrs: { "aria-label": "Plan" } },
 *     ...plans.map(value => ui.el("label", {},
 *       RadioGroup.Root(ui, group, { slotProps: { value } }, RadioGroup.Indicator(ui, group, { slotProps: { value } })),
 *       RadioGroup.Input(ui, group, { slotProps: { value } }),
 *       value))))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const RadioGroup = {
  /**
   * The `@ui-sdk/core` primitive behind the radio group: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: radioGroup,
  /**
   * Creates a radio group that lives as long as the current `Scope`, for a layer or a service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: RadioGroupInit) => makePrimitive(radioGroup, inToolbar(options)),
  /**
   * Creates a radio group owned by one `Page.component`: allocate it in the component's
   * `state` and draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: RadioGroupInit) => localPrimitive(radioGroup, inToolbar(options)),
  ...radioGroupParts,
} as const

/**
 * The options of the `radioGroup` primitive from `@ui-sdk/core/radio`, which
 * `RadioGroup.make` and `RadioGroup.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type RadioGroupOptions<T extends string = string> = SdkRadioGroupOptions<T>

/**
 * What `RadioGroup.make` and `RadioGroup.local` take: the group's options and `id`, and the
 * toolbar it sits in.
 *
 * @since 0.2.0
 * @category Controls
 */
export type RadioGroupInit = PrimitiveInit<RadioGroupOptions> & {
  /**
   * The `Toolbar` it sits in. Its radios then take part in the toolbar's single tab stop and
   * arrow keys, and take the toolbar's `disabled`.
   */
  readonly toolbar?: PrimitiveParts<typeof toolbar>
}

const inToolbar = ({ toolbar, ...options }: RadioGroupInit) =>
  toolbar === undefined ? options : { ...options, toolbar: scopeOf(toolbar) }
