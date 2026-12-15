import { button, type ButtonOptions as SdkButtonOptions } from "@ui-sdk/core/button"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

/**
 * The handle `Button.make` returns. Parts take it, or a `Button.local` handle, as their second
 * argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type ButtonHandle = PrimitiveHandle<typeof button>

const buttonParts = createParts(button, {
  root: { tag: "button", defaultAttrs: { type: "button" } },
})

/**
 * A button that can stay focusable while disabled and can announce a pending action.
 *
 * Follows the WAI-ARIA button pattern from `@ui-sdk/core`: `Root` draws a native `<button>`,
 * `type="button"` unless the options say otherwise. `focusableWhenDisabled` keeps a disabled
 * button in the tab order. It has no form input of its own.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { Button } from "@adeptus/ui/button"
 *
 * export const Save = Page.component({
 *   state: () => ({ save: Button.local({ id: "save" }) }),
 * }, (_, __, ui) => {
 *   const { save } = ui.state.value
 *   return save.render({}, () => Button.Root(ui, save, { attrs: { class: "primary" } }, "Save"))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const Button = {
  /**
   * The `@ui-sdk/core` primitive behind the button: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: button,
  /**
   * Creates a button that lives as long as the current `Scope`, for a layer or a service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: PrimitiveInit<ButtonOptions>) => makePrimitive(button, options),
  /**
   * Creates a button owned by one `Page.component`: allocate it in the component's `state` and
   * draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: PrimitiveInit<ButtonOptions>) => localPrimitive(button, options),
  ...buttonParts,
} as const

/**
 * The options of the `button` primitive from `@ui-sdk/core/button`, which
 * `Button.make` and `Button.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type ButtonOptions = SdkButtonOptions
