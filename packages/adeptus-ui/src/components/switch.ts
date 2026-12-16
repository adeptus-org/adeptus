import { switchPrimitive, type SwitchOptions as SdkSwitchOptions } from "@ui-sdk/core/switch"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

/**
 * The handle `Switch.make` returns. Parts take it, or a `Switch.local` handle, as their second
 * argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type SwitchHandle = PrimitiveHandle<typeof switchPrimitive>

const parts = createParts(switchPrimitive, {
  root: { tag: "button", defaultAttrs: { type: "button" } },
  thumb: "span",
  input: "input",
})

/**
 * An on and off switch.
 *
 * Follows the WAI-ARIA switch pattern from `@ui-sdk/core`: `Root` is a button with
 * `role="switch"` and `aria-checked`, and `Thumb` shows its position. `Input` is a hidden
 * native checkbox that submits `name` with its `value`, `on` by default, while the switch is
 * on.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { Switch } from "@adeptus/ui/switch"
 *
 * export const Compact = Page.component({
 *   state: () => ({ checked: false, toggle: Switch.local({ id: "compact", name: "compact", checked: false }) }),
 * }, (_, __, ui) => {
 *   const { checked, toggle } = ui.state.value
 *   return toggle.render({
 *     checked,
 *     onCheckedChange: next => ui.state.update(s => ({ ...s, checked: next })),
 *   }, () => ui.el("label", {},
 *     Switch.Root(ui, toggle, {}, Switch.Thumb(ui, toggle)),
 *     Switch.Input(ui, toggle),
 *     "Compact mode"))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const Switch = {
  /**
   * The `@ui-sdk/core` primitive behind the switch: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: switchPrimitive,
  /**
   * Creates a switch that lives as long as the current `Scope`, for a layer or a service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: PrimitiveInit<SwitchOptions>) => makePrimitive(switchPrimitive, options),
  /**
   * Creates a switch owned by one `Page.component`: allocate it in the component's `state` and
   * draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It takes the initial `checked`, which `render` controls from then on. It starts
   * when its first part mounts and stops once none is mounted. The Effects its callbacks
   * return run with the services of the page that draws it.
   *
   * @since 0.1.0
   * @category Controls
   */
  local: (options: PrimitiveInit<SwitchOptions> & { readonly checked: boolean }) =>
    localPrimitive(switchPrimitive, options),
  ...parts,
  // Parts newer than the control. The API reference describes each from its slot.
  /** @since 0.2.0 */
  Input: parts.Input,
} as const

/**
 * The options of the `switchPrimitive` primitive from `@ui-sdk/core/switch`, which
 * `Switch.make` and `Switch.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type SwitchOptions = SdkSwitchOptions
